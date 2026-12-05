/**
 * Feature-based quota enforcement.
 *
 * One row per user in `user_quotas` holds a `usage` JSONB map of
 * per-action counters, incremented atomically, so a check is O(1)
 * rather than a SUM over usage records. Limits come from the plan
 * catalogue the product registered; this module knows no action names.
 *
 * A counter is a lifetime total unless the product says its limits are
 * per month (`registerFeatureQuotaPeriod(slug, "month")`). Then the row's
 * `period_start` says which month `usage` was counted in, and a row from
 * an earlier month reads as unused: the first count in the new month
 * replaces it, in the same statement that counts. No scheduled job
 * resets anything, so a missed run cannot leave a limit spent.
 * `total_cost_usd` is a running total either way.
 *
 * `checkFeatureQuota` reads the counter and `recordFeatureUsage` adds to
 * it later, so requests running at once can each pass the check;
 * `consumeFeatureQuota` checks and counts in one statement, so they
 * cannot.
 */

import { db } from "@intelligo-dev/core/db";
import { userQuotas } from "@intelligo-dev/core/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getDefaultProductSlug, getPlanConfigs } from "./plans";
import {
  getActionLimitKey,
  getFeatureQuotaPeriod,
  getUpgradeMessage,
} from "./plan-registry";
import { getCurrentPeriodStart } from "./quota-usage";

/**
 * An opaque action slug owned by the vertical product — "chat",
 * "assessment", "invoice_scan". Nothing here enumerates them.
 */
export type QuotaAction = string;

export interface FeatureQuotaResult {
  allowed: boolean;
  action: QuotaAction;
  used: number;
  limit: number;
  remaining: number;
  percentage: number;
  /**
   * True once usage crosses 80%. The sentence that says so is the
   * consumer's, in the product's own voice.
   */
  nearingLimit: boolean;
  /** Registered by the product through `registerUpgradeMessages()`. */
  upgradeMessage?: string;
}

/**
 * Resolve the limit for a (plan, action) pair through the registry.
 *
 * The limit field is normally the action slug itself; a product whose
 * limit names differ (`chat` capped by `chatMessages`) declares the
 * remap via registerActionLimitKeys. An action with no limit configured
 * resolves to 0 — refused, not silently unlimited.
 */
function getActionLimit(
  plan: string,
  action: QuotaAction,
  productSlug: string = getDefaultProductSlug()
): number {
  const configs = getPlanConfigs(productSlug);
  const planConfig = configs[plan] ?? configs.free;
  if (!planConfig) return 0;

  const limitKey = getActionLimitKey(productSlug, action);
  const limit = (planConfig.limits as unknown as Record<string, unknown>)[
    limitKey
  ];
  return typeof limit === "number" ? limit : 0;
}

/**
 * The start of the month the product's counters are in, or null when
 * they are lifetime totals.
 */
function currentPeriod(
  productSlug: string = getDefaultProductSlug()
): Date | null {
  return getFeatureQuotaPeriod(productSlug) === "month"
    ? getCurrentPeriodStart()
    : null;
}

/**
 * The SQL for one more use of `action`: the counter as it stands in the
 * current period, and the `usage` and `period_start` to write. With no
 * period the row is read as it is. With one, a row counted in another
 * period is empty, and writing to it moves it to this one. Evaluated
 * against the row inside the UPDATE, so a statement that waited on
 * another's lock sees what that one wrote.
 */
function countOnce(action: QuotaAction, period: Date | null) {
  const stored = sql`COALESCE((${userQuotas.usage}->>${action}::text)::int, 0)`;
  if (!period) {
    return {
      counter: stored,
      set: {
        usage: sql`COALESCE(${userQuotas.usage}, '{}'::jsonb) || jsonb_build_object(${action}::text, ${stored} + 1)`,
      },
    };
  }
  const start = sql`${period.toISOString()}::timestamp`;
  const stale = sql`${userQuotas.periodStart} IS DISTINCT FROM ${start}`;
  const counter = sql`(CASE WHEN ${stale} THEN 0 ELSE ${stored} END)`;
  return {
    counter,
    set: {
      usage: sql`(CASE WHEN ${stale} THEN '{}'::jsonb ELSE COALESCE(${userQuotas.usage}, '{}'::jsonb) END) || jsonb_build_object(${action}::text, ${counter} + 1)`,
      periodStart: sql`${start}`,
    },
  };
}

/**
 * Get or create user quota record
 */
type EnsuredQuota = {
  usage: Record<string, number>;
};

/** A row's counters as they stand in `period`: none, if it was counted in another. */
function usageIn(
  row: { usage: unknown; periodStart: Date | null } | undefined,
  period: Date | null
): Record<string, number> {
  if (!row) return {};
  if (period && row.periodStart?.getTime() !== period.getTime()) return {};
  return (row.usage as Record<string, number> | null) ?? {};
}

async function ensureUserQuota(
  userId: string,
  workspaceId: string,
  plan: string,
  period: Date | null = currentPeriod()
): Promise<EnsuredQuota> {
  const scope = and(
    eq(userQuotas.userId, userId),
    eq(userQuotas.workspaceId, workspaceId)
  );

  const existing = await db.select().from(userQuotas).where(scope).limit(1);

  if (existing[0]) {
    if (existing[0].plan !== plan) {
      await db
        .update(userQuotas)
        .set({ plan, updatedAt: new Date() })
        .where(scope);
    }
    return { usage: usageIn(existing[0], period) };
  }

  // Two first calls race here: the second insert is a no-op, and that
  // call reads the row the first one wrote.
  const inserted = await db
    .insert(userQuotas)
    .values({
      id: crypto.randomUUID(),
      userId,
      workspaceId,
      plan,
    })
    .onConflictDoNothing({
      target: [userQuotas.userId, userQuotas.workspaceId],
    })
    .returning({ id: userQuotas.id });
  if (inserted.length > 0) return { usage: {} };

  const [row] = await db.select().from(userQuotas).where(scope).limit(1);
  return { usage: usageIn(row, period) };
}

/**
 * Check if user can perform an action
 */
export async function checkFeatureQuota(
  userId: string,
  workspaceId: string,
  plan: string,
  action: QuotaAction
): Promise<FeatureQuotaResult> {
  const quota = await ensureUserQuota(userId, workspaceId, plan);
  return quotaResult(plan, action, quota.usage[action] ?? 0);
}

/**
 * Count one use of `action` if the plan's limit still allows it, and
 * report the result — the check and the increment are one conditional
 * UPDATE, so requests running at once never take the counter past the
 * limit. A refused call counts nothing. Use it instead of
 * `checkFeatureQuota` + `recordFeatureUsage` where the limit must hold
 * under concurrency.
 */
export async function consumeFeatureQuota(
  userId: string,
  workspaceId: string,
  plan: string,
  action: QuotaAction,
  costUsd: number = 0
): Promise<FeatureQuotaResult> {
  const period = currentPeriod();
  await ensureUserQuota(userId, workspaceId, plan, period);
  const limit = getActionLimit(plan, action);
  const { counter, set } = countOnce(action, period);
  const scope = and(
    eq(userQuotas.userId, userId),
    eq(userQuotas.workspaceId, workspaceId)
  );

  const [counted] = await db
    .update(userQuotas)
    .set({
      ...set,
      totalCostUsd: sql`${userQuotas.totalCostUsd} + ${costUsd}`,
      updatedAt: new Date(),
    })
    .where(limit === -1 ? scope : and(scope, sql`${counter} < ${limit}::int`))
    .returning({ usage: userQuotas.usage });

  if (counted) {
    // Reported after counting: this use was allowed even when it was
    // the last one the limit had.
    const usage = (counted.usage as Record<string, number> | null) ?? {};
    const { upgradeMessage: _spent, ...result } = quotaResult(
      plan,
      action,
      usage[action] ?? 0,
      limit
    );
    return { ...result, allowed: true };
  }

  const quota = await ensureUserQuota(userId, workspaceId, plan, period);
  const used = Math.max(quota.usage[action] ?? 0, limit);
  return quotaResult(plan, action, used, limit);
}

/** The result of a check that found `used` against the plan's limit. */
function quotaResult(
  plan: string,
  action: QuotaAction,
  used: number,
  limit: number = getActionLimit(plan, action)
): FeatureQuotaResult {
  // Unlimited (-1)
  if (limit === -1) {
    return {
      allowed: true,
      action,
      used,
      limit: -1,
      remaining: -1,
      percentage: 0,
      nearingLimit: false,
    };
  }

  const remaining = Math.max(0, limit - used);
  // Stryker disable next-line ConditionalExpression,EqualityOperator: equivalent — a limit of zero or less never reaches this value: -1 returned above, and the exceeded branch below reports 100 of its own.
  const percentage = limit > 0 ? Math.round((used / limit) * 100) : 0;

  // Exceeded — pull the upgrade copy from the product registry.
  if (used >= limit) {
    return {
      allowed: false,
      action,
      used,
      limit,
      remaining: 0,
      percentage: 100,
      nearingLimit: true,
      upgradeMessage:
        getUpgradeMessage(getDefaultProductSlug(), plan, action) ?? "Upgrade",
    };
  }

  return {
    allowed: true,
    action,
    used,
    limit,
    remaining,
    percentage,
    nearingLimit: percentage >= 80,
  };
}

/**
 * Record one completed action (atomic increment).
 *
 * The whole increment happens in SQL — `usage || jsonb_build_object(...)`
 * reads and writes the counter inside a single UPDATE, so concurrent
 * requests for the same user cannot lose an increment the way a
 * read-modify-write in application code would.
 */
export async function recordFeatureUsage(
  userId: string,
  workspaceId: string,
  action: QuotaAction,
  costUsd: number = 0
): Promise<void> {
  await db
    .update(userQuotas)
    .set({
      ...countOnce(action, currentPeriod()).set,
      totalCostUsd: sql`${userQuotas.totalCostUsd} + ${costUsd}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(userQuotas.userId, userId),
        eq(userQuotas.workspaceId, workspaceId)
      )
    );
}

/** Quota stats for the given action slugs, for dashboard display. */
export async function getUserQuotaStats(
  userId: string,
  workspaceId: string,
  plan: string,
  actions: readonly QuotaAction[]
): Promise<Record<string, FeatureQuotaResult>> {
  const results = await Promise.all(
    actions.map((action) =>
      checkFeatureQuota(userId, workspaceId, plan, action)
    )
  );
  return Object.fromEntries(
    actions.map((action, i) => [action, results[i]!])
  ) as Record<string, FeatureQuotaResult>;
}
