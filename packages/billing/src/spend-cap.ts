/**
 * A deployment's spend cap: the most its providers may be paid, per UTC
 * day and in total, across every workspace. A workspace's own allowance
 * bounds what one customer spends; this bounds the deployment — a public
 * demo, a free tier, a launch day.
 *
 * Off until the composition root registers one. While it is on, admission
 * holds each run's worst-case provider cost against the cap under one
 * deployment-wide lock and refuses a run that would cross it
 * (`spend_cap_reached`); settlement records what the run cost in
 * `deployment_spend_daily`, in the charge's own transaction. The total
 * counts what settled while a cap was registered.
 */

import { db } from "@intelligo-dev/core/db";
import {
  creditReservations,
  deploymentSpendDaily,
} from "@intelligo-dev/core/db/schema";
import { fromMajor, money, type Money } from "@intelligo-dev/core/money";
import { createRegistryRef } from "@intelligo-dev/core/registry";
import { and, eq, gt, sql } from "drizzle-orm";

export type SpendCap = {
  /** Most the providers may be paid in one UTC day, in USD. */
  dailyUsd?: number;
  /** Most they may be paid in total, in USD. */
  totalUsd?: number;
};

type Caps = { daily: Money | null; total: Money | null };

const registered = createRegistryRef<Caps | null>("billing/spend-cap", null);

function usd(value: number | undefined, name: string): Money | null {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number of US dollars.`);
  }
  return fromMajor(value, "USD");
}

/** Turn the cap on. Call once, from the composition root. */
export function registerSpendCap(cap: SpendCap): void {
  const daily = usd(cap.dailyUsd, "dailyUsd");
  const total = usd(cap.totalUsd, "totalUsd");
  if (!daily && !total) {
    throw new Error("A spend cap needs dailyUsd, totalUsd or both.");
  }
  registered.set({ daily, total });
}

/** For tests composing a fresh root. */
export function clearSpendCap(): void {
  registered.set(null);
}

export function getSpendCap(): Caps | null {
  return registered.get();
}

/** The UTC day a moment falls in, as Postgres stores a `date`. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The start of the UTC day after `at`: when a daily cap resets. */
export function nextUtcDay(at: Date): Date {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1)
  );
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Tx | typeof db;

const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('intelligo:spend-cap'))`;

/**
 * Settled and held provider cost, today and in total, in USD micros.
 *
 * One statement, so both sums come from one snapshot. A settlement
 * moves a run's cost from held to spent in its own transaction, under
 * its workspace's lock alone; read as two statements, one that commits
 * between them is in neither sum, and the run it settled is missing
 * from the decision.
 */
async function readSpend(reader: Reader, now: Date) {
  const day = utcDay(now);
  const held = reader
    .select({
      total: sql<number>`coalesce(sum(${creditReservations.providerEstimateMicros}), 0)::bigint`,
    })
    .from(creditReservations)
    .where(
      and(
        eq(creditReservations.status, "active"),
        gt(creditReservations.expiresAt, now)
      )
    );
  const [row] = await reader
    .select({
      today: sql<number>`coalesce(sum(${deploymentSpendDaily.providerCostMicros}) filter (where ${deploymentSpendDaily.day} = ${day}), 0)::bigint`,
      total: sql<number>`coalesce(sum(${deploymentSpendDaily.providerCostMicros}), 0)::bigint`,
      held: sql<number>`(${held})`,
    })
    .from(deploymentSpendDaily);
  return {
    today: Number(row?.today ?? 0),
    total: Number(row?.total ?? 0),
    held: Number(row?.held ?? 0),
  };
}

export type SpendCapDecision =
  | { allowed: true }
  | {
      allowed: false;
      scope: "daily" | "total";
      /** When the daily cap resets; unset for the total, which does not. */
      retryAt?: Date;
      /**
       * Set when the run's own worst case is larger than the cap: no
       * amount of waiting admits it, so there is no time to retry. The
       * cap is below what one run can hold, or the run asks for more
       * steps or output than the cap leaves room for.
       */
      holdExceedsCap?: { holdMicros: number; capMicros: number };
    };

function decide(
  spend: { today: number; total: number; held: number },
  hold: number,
  now: Date
): SpendCapDecision {
  const caps = registered.get();
  if (!caps) return { allowed: true };
  // A run larger than the cap is refused whatever has been spent, today
  // and every day after: that is the cap's size against the run's, not
  // a limit that has been reached, and it resets at no time.
  for (const scope of ["total", "daily"] as const) {
    const limit = caps[scope];
    if (limit && hold > limit.amount) {
      return {
        allowed: false,
        scope,
        holdExceedsCap: { holdMicros: hold, capMicros: limit.amount },
      };
    }
  }
  // A hold already admitted today counts against today; one from before
  // midnight that is still running counts too, which errs towards refusing.
  if (caps.total && spend.total + spend.held + hold > caps.total.amount) {
    return { allowed: false, scope: "total" };
  }
  if (caps.daily && spend.today + spend.held + hold > caps.daily.amount) {
    return { allowed: false, scope: "daily", retryAt: nextUtcDay(now) };
  }
  return { allowed: true };
}

/**
 * Inside admission's transaction, before the reservation is written: take
 * the deployment-wide lock, so admissions in every workspace see each
 * other's holds, and decide whether `holdMicros` more fits under the cap.
 * Does nothing, and takes no lock, while no cap is registered.
 */
export async function admitUnderSpendCap(
  tx: Tx,
  holdMicros: number,
  now = new Date()
): Promise<SpendCapDecision> {
  if (!registered.get()) return { allowed: true };
  await tx.execute(LOCK);
  return decide(await readSpend(tx, now), holdMicros, now);
}

/** The same decision without a lock or a hold, for estimates. */
export async function estimateUnderSpendCap(
  holdMicros: number,
  now = new Date()
): Promise<SpendCapDecision> {
  if (!registered.get()) return { allowed: true };
  return decide(await readSpend(db, now), holdMicros, now);
}

/**
 * The estimate for several holds from one read of what has been spent:
 * a page that prices every model its picker offers asks once.
 */
export async function spendCapEstimator(
  now = new Date()
): Promise<(holdMicros: number) => SpendCapDecision> {
  if (!registered.get()) return () => ({ allowed: true });
  const spend = await readSpend(db, now);
  return (holdMicros) => decide(spend, holdMicros, now);
}

/** Inside a charge's transaction: what the provider was paid, added to today. */
export async function recordDeploymentSpend(
  tx: Tx,
  providerCost: Money,
  now = new Date()
): Promise<void> {
  if (!registered.get() || providerCost.amount <= 0) return;
  await tx
    .insert(deploymentSpendDaily)
    .values({ day: utcDay(now), providerCostMicros: providerCost.amount })
    .onConflictDoUpdate({
      target: deploymentSpendDaily.day,
      set: {
        providerCostMicros: sql`${deploymentSpendDaily.providerCostMicros} + ${providerCost.amount}`,
      },
    });
}

export type SpendSummary = {
  caps: { daily: Money | null; total: Money | null };
  today: Money;
  total: Money;
  /** Worst cases of the runs admitted and not yet settled. */
  held: Money;
  /** Most recent first. */
  days: { day: string; providerCost: Money }[];
};

/**
 * The deployment's spend against its cap, as aggregates only — no
 * workspace, user or model — so a public page or a badge can show it.
 */
export async function getSpendSummary(
  options: { days?: number; now?: Date } = {}
): Promise<SpendSummary> {
  const now = options.now ?? new Date();
  const [spend, rows] = await Promise.all([
    readSpend(db, now),
    db
      .select()
      .from(deploymentSpendDaily)
      .orderBy(sql`${deploymentSpendDaily.day} desc`)
      .limit(Math.min(366, Math.max(1, options.days ?? 30))),
  ]);
  const caps = registered.get();
  return {
    caps: { daily: caps?.daily ?? null, total: caps?.total ?? null },
    today: money(spend.today, "USD"),
    total: money(spend.total, "USD"),
    held: money(spend.held, "USD"),
    days: rows.map((row) => ({
      day: row.day,
      providerCost: money(Number(row.providerCostMicros), "USD"),
    })),
  };
}
