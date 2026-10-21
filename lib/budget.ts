import "server-only";

import { db } from "@intelligo-dev/core/db";
import type { ExecutionPorts } from "@intelligo-dev/executions";
import {
  getModelPricing,
  providerCost,
  type Workload,
} from "@intelligo-dev/executions/pricing";
import { desc, eq, sql } from "drizzle-orm";

import { spendDaily, spendHolds } from "@/lib/db/schema";

/**
 * The deployment's spend caps on provider cost, across every workspace.
 * A workspace's own allowance is the billing engine's; this is the ceiling
 * over all of them, so a public demo cannot cost more than it was given.
 *
 * Admission holds a run's worst case (every step writing its model's
 * output limit) under one lock, and refuses when the hold would cross the
 * day's cap or the total; settlement swaps the hold for what the run cost.
 */

export const BUDGET_EXHAUSTED = "budget_exhausted";

const usdMicros = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Math.round((Number.isFinite(value) && value >= 0 ? value : fallback) * 1e6);
};

export function budgetCaps(): { dailyMicros: number; totalMicros: number } {
  return {
    dailyMicros: usdMicros("SPEND_DAILY_CAP_USD", 1),
    totalMicros: usdMicros("SPEND_TOTAL_CAP_USD", 18),
  };
}

export const utcDay = (at = new Date()) => at.toISOString().slice(0, 10);

/** Admission's default prompt size when the caller names none. */
const DEFAULT_INPUT_TOKENS = 16_000;

/** What one run on `model` could cost the provider at most, USD micros. */
export function worstCaseMicros(model: string, workload: Workload = {}): number {
  const pricing = getModelPricing(model);
  if (!pricing) return 0;
  const steps = Math.max(1, Math.floor(workload.steps ?? 1));
  const input = Math.max(0, Math.ceil(workload.inputTokens ?? DEFAULT_INPUT_TOKENS));
  return providerCost(model, input * steps, pricing.maxOutputTokens * steps)
    .amount;
}

const lock = sql`select pg_advisory_xact_lock(hashtext('idea-partner:spend'))`;

export type HoldDecision =
  | { allowed: true; heldMicros: number }
  | { allowed: false; scope: "daily" | "total" };

export async function holdSpend(input: {
  requestId: string;
  model: string;
  workload?: Workload;
}): Promise<HoldDecision> {
  const held = worstCaseMicros(input.model, input.workload);
  if (held === 0) return { allowed: true, heldMicros: 0 };
  const caps = budgetCaps();
  const day = utcDay();
  return db.transaction(async (tx) => {
    await tx.execute(lock);
    const [totals] = await tx
      .select({
        spent: sql<number>`coalesce(sum(${spendDaily.spentMicros}), 0)::bigint`,
        held: sql<number>`coalesce(sum(${spendDaily.heldMicros}), 0)::bigint`,
      })
      .from(spendDaily);
    const [today] = await tx
      .select()
      .from(spendDaily)
      .where(eq(spendDaily.day, day));
    const used = Number(totals?.spent ?? 0) + Number(totals?.held ?? 0);
    const usedToday = (today?.spentMicros ?? 0) + (today?.heldMicros ?? 0);
    if (used + held > caps.totalMicros) {
      return { allowed: false, scope: "total" } as const;
    }
    if (usedToday + held > caps.dailyMicros) {
      return { allowed: false, scope: "daily" } as const;
    }
    await tx
      .insert(spendDaily)
      .values({ day, heldMicros: held })
      .onConflictDoUpdate({
        target: spendDaily.day,
        set: { heldMicros: sql`${spendDaily.heldMicros} + ${held}` },
      });
    await tx.insert(spendHolds).values({
      requestId: input.requestId,
      day,
      model: input.model,
      heldMicros: held,
    });
    return { allowed: true, heldMicros: held } as const;
  });
}

/**
 * Books a fee that is not tokens — a search provider's per-result price —
 * if the caps still have room for it. The workspace's ledger never sees
 * it; the deployment's cap is what it would otherwise slip past.
 */
export async function chargeFixedSpend(micros: number): Promise<boolean> {
  if (micros <= 0) return true;
  const caps = budgetCaps();
  const day = utcDay();
  return db.transaction(async (tx) => {
    await tx.execute(lock);
    const [totals] = await tx
      .select({
        used: sql<number>`coalesce(sum(${spendDaily.spentMicros} + ${spendDaily.heldMicros}), 0)::bigint`,
      })
      .from(spendDaily);
    const [today] = await tx
      .select()
      .from(spendDaily)
      .where(eq(spendDaily.day, day));
    const usedToday = (today?.spentMicros ?? 0) + (today?.heldMicros ?? 0);
    if (
      Number(totals?.used ?? 0) + micros > caps.totalMicros ||
      usedToday + micros > caps.dailyMicros
    ) {
      return false;
    }
    await tx
      .insert(spendDaily)
      .values({ day, spentMicros: micros })
      .onConflictDoUpdate({
        target: spendDaily.day,
        set: { spentMicros: sql`${spendDaily.spentMicros} + ${micros}` },
      });
    return true;
  });
}

/**
 * Books what a run cost and lets its hold go. Idempotent: the hold row is
 * deleted in the same transaction, so a second settlement of the same
 * request finds nothing to swap and books nothing.
 */
export async function settleSpend(input: {
  requestId: string;
  model?: string;
  inputTokens: number;
  outputTokens: number;
}): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(lock);
    const [hold] = await tx
      .delete(spendHolds)
      .where(eq(spendHolds.requestId, input.requestId))
      .returning();
    if (!hold) return;
    const model = input.model ?? hold.model;
    const spent = getModelPricing(model)
      ? providerCost(model, input.inputTokens, input.outputTokens).amount
      : 0;
    await tx
      .update(spendDaily)
      .set({
        heldMicros: sql`greatest(${spendDaily.heldMicros} - ${hold.heldMicros}, 0)`,
        spentMicros: sql`${spendDaily.spentMicros} + ${spent}`,
      })
      .where(eq(spendDaily.day, hold.day));
  });
}

export async function releaseSpend(requestId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(lock);
    const [hold] = await tx
      .delete(spendHolds)
      .where(eq(spendHolds.requestId, requestId))
      .returning();
    if (!hold) return;
    await tx
      .update(spendDaily)
      .set({
        heldMicros: sql`greatest(${spendDaily.heldMicros} - ${hold.heldMicros}, 0)`,
      })
      .where(eq(spendDaily.day, hold.day));
  });
}

/**
 * Holds older than any run can last: a process that died between
 * admission and settlement. Released by the maintenance cron, so a crash
 * cannot shrink the budget for good.
 */
export async function releaseStaleHolds(olderThanMinutes = 30): Promise<number> {
  const stale = await db
    .select({ requestId: spendHolds.requestId })
    .from(spendHolds)
    .where(
      sql`${spendHolds.createdAt} < now() - make_interval(mins => ${olderThanMinutes})`
    );
  for (const { requestId } of stale) await releaseSpend(requestId);
  return stale.length;
}

export type SpendSummary = {
  caps: { dailyMicros: number; totalMicros: number };
  todayMicros: number;
  totalMicros: number;
  heldMicros: number;
  days: { day: string; spentMicros: number }[];
};

export async function spendSummary(days = 30): Promise<SpendSummary> {
  const rows = await db
    .select()
    .from(spendDaily)
    .orderBy(desc(spendDaily.day));
  const today = utcDay();
  return {
    caps: budgetCaps(),
    todayMicros: rows.find((row) => row.day === today)?.spentMicros ?? 0,
    totalMicros: rows.reduce((sum, row) => sum + Number(row.spentMicros), 0),
    heldMicros: rows.reduce((sum, row) => sum + Number(row.heldMicros), 0),
    days: rows
      .slice(0, days)
      .map((row) => ({ day: row.day, spentMicros: Number(row.spentMicros) })),
  };
}

/**
 * The billing engine's execution ports with the deployment cap in front:
 * the cap is held first, then the workspace's own allowance; a refusal by
 * either lets go of what was already held.
 */
export function withSpendBudget(
  ports: Required<ExecutionPorts>
): Required<ExecutionPorts> {
  return {
    ...ports,
    async checkEntitlement(request) {
      if (request.model && !request.price) {
        const hold = await holdSpend({
          requestId: request.requestId,
          model: request.model,
          workload: request.workload,
        });
        if (!hold.allowed) {
          return {
            allowed: false,
            code: BUDGET_EXHAUSTED,
            reason:
              hold.scope === "daily"
                ? "Today's model budget for this demo is spent. It resets at midnight UTC."
                : "This demo's model budget is spent.",
          };
        }
      }
      const decision = await ports.checkEntitlement(request);
      if (!decision.allowed) await releaseSpend(request.requestId);
      return decision;
    },
    async settleUsage(settlement) {
      const result = await ports.settleUsage(settlement);
      await settleSpend({
        requestId: settlement.requestId,
        model: settlement.model,
        inputTokens: settlement.inputTokens,
        outputTokens: settlement.outputTokens,
      });
      return result;
    },
    async releaseHold(input) {
      await ports.releaseHold(input);
      await releaseSpend(input.requestId);
    },
  };
}
