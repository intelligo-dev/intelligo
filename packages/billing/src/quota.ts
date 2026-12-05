/**
 * Quota enforcement engine: checks limits before AI requests and records
 * consumption atomically after completion.
 *
 * Race condition safety:
 * - All writes use SQL-level atomic operations (ON CONFLICT DO UPDATE with sql``)
 * - Credit deduction uses SQL arithmetic (not JS read-modify-write)
 * - Transaction wraps insert + upsert + deduction for all-or-nothing semantics
 */

import { db } from "@intelligo-dev/core/db";
import {
  usageRecords,
  monthlyUsage,
  creditBalances,
  creditReservations,
  trialCredits,
} from "@intelligo-dev/core/db/schema";
import { eq, sql, and, gte, lte, gt, ne, isNotNull } from "drizzle-orm";
import { getActiveTrialGrant } from "./trial";
import { checkNotificationTriggers } from "./notifications";
import {
  UnknownModelError,
  chargeFor,
  estimateWorstCaseCost,
  type BillingRate,
  type Workload,
} from "@intelligo-dev/executions/pricing";
import {
  admitUnderSpendCap,
  estimateUnderSpendCap,
  recordDeploymentSpend,
  spendCapEstimator,
  type SpendCapDecision,
} from "./spend-cap";
import {
  isNegative,
  isZero,
  money,
  subtract,
  zero,
  type Money,
} from "@intelligo-dev/core/money";
import {
  getBillingSettings,
  type ResolvedBillingSettings,
} from "./billing-settings";
import { deleteInBatches } from "./batched-delete";
import { getWorkspaceBilling, getWorkspacePlanSlug } from "./queries";
import type { BillingReader } from "./reader";
import type {
  HoldExtensionResult,
  QuotaCheckResult,
  QuotaEstimate,
  QuotaAdmission,
  RecordUsageParams,
  SettlementOutcome,
  UsageSummary,
} from "./quota-types";
import { getPlanMessageLimit, getPlanMonthlyAllowance } from "./quota-plan";
import { BillingNotConfiguredError } from "./plan-registry";
import {
  busyRetryAt,
  isLockTimeout,
  lockWorkspace,
  withLockRetry,
  WORKSPACE_BUSY_REASON,
} from "./workspace-lock";
import { warnDeprecated } from "./deprecation";
import {
  assertChargeable,
  assertProviderCost,
  decideQuota,
  type Pools,
  type Price,
} from "./quota-decision";
import { allowanceShare, remainderShares } from "./charge-split";
import { createLogger } from "@intelligo-dev/core/logger";
import { runInBackground } from "@intelligo-dev/core/request-context";
import {
  isUniqueViolation,
  requestIdTaken,
  type ExecutionPayer,
} from "@intelligo-dev/executions";

export type {
  SettlementOutcome,
  QuotaRefusalCode,
  QuotaEstimate,
  QuotaAdmission,
  HoldExtensionResult,
} from "./quota-types";
import {
  getCurrentMonthlyUsage,
  getCurrentPeriodStart,
  getCurrentPeriodEnd,
} from "./quota-usage";

export { assertChargeable } from "./quota-decision";

// ---------------------------------------------------------------------------
// Admission
// ---------------------------------------------------------------------------

/**
 * Reads the pools through `reader`: inside admission that is the
 * transaction holding the workspace lock, so the reads share its
 * connection and its snapshot instead of taking a second one from the
 * pool while the first waits.
 *
 * A ledger row in another currency than the deployment's is not
 * spendable (see `updateBillingSettings`): its pool reads as empty, and
 * a period row in another currency leaves no allowance.
 */
async function readPools(
  workspaceId: string,
  reader: BillingReader = db,
  resolved?: ResolvedBillingSettings
): Promise<Pools> {
  const settings = resolved ?? (await getBillingSettings());
  const billing = await getWorkspaceBilling(workspaceId, reader);
  const monthly = await getCurrentMonthlyUsage(workspaceId, reader);
  const trial = await getActiveTrialGrant(workspaceId, reader);

  const planSlug = billing.plan?.slug ?? "free";
  const foreign = (rowCurrency: string | null | undefined) =>
    rowCurrency != null && rowCurrency !== settings.currency;

  const pooled = (
    micros: number | null | undefined,
    rowCurrency: string | null | undefined
  ): Money =>
    foreign(rowCurrency)
      ? zero(settings.currency)
      : money(Math.max(0, micros ?? 0), settings.currency);

  const allowance = getPlanMonthlyAllowance(planSlug, settings.currency);
  const used = foreign(monthly.currency)
    ? allowance
    : pooled(monthly.allowanceUsedMicros, monthly.currency);
  const planLeft = subtract(allowance, used);
  const trialRemaining = trial.active
    ? pooled(trial.remainingMicros, trial.currency)
    : zero(settings.currency);

  return {
    planSlug,
    trialActive: trial.active,
    allowance,
    used,
    planRemaining: isNegative(planLeft) ? zero(settings.currency) : planLeft,
    topupBalance: pooled(
      billing.creditBalance.balanceMicros,
      billing.creditBalance.currency
    ),
    trialRemaining,
    rate: {
      currency: settings.currency,
      usdRateMicros: settings.usdRateMicros,
      marginBp: settings.marginBp,
    },
  };
}

const DEFAULT_MODEL_ID = "google/gemini-2.5-flash";

const log = createLogger("Quota");

/** What `estimateQuota`/`reserveQuota` return when billing is unconfigured. */
function notConfigured(): QuotaCheckResult {
  return {
    allowed: false,
    code: "billing_not_configured",
    reason:
      "Billing is not configured for this deployment: no product or plans are registered.",
    billingMode: "subscription",
    usage: { used: 0, limit: 0, percentage: 0 },
    usingTrialCredits: false,
    graceActive: false,
  };
}

function priceOf(options?: {
  modelId?: string;
  amount?: Money;
  workload?: Workload;
}): Price {
  return options?.amount
    ? { amount: options.amount }
    : {
        modelId: options?.modelId ?? DEFAULT_MODEL_ID,
        workload: options?.workload,
      };
}

/**
 * What a run is held at against the deployment's spend cap, in USD
 * micros: a model's worst case before the margin, or a fixed price's
 * declared provider cost. A fixed price with none is held at nothing; its
 * tokens count when it settles.
 */
function providerHoldOf(price: Price, providerCost?: Money): number {
  if (!("amount" in price)) {
    return estimateWorstCaseCost(price.modelId, price.workload).amount;
  }
  if (!providerCost) return 0;
  assertProviderCost(providerCost);
  return providerCost.amount;
}

/**
 * A refused run larger than the cap itself is the operator's to fix and
 * invisible from the outside: every run of that size is refused however
 * little has been spent. Logged where a run is refused, not where a page
 * asks for an estimate.
 */
function logOversizedHold(
  cap: Extract<SpendCapDecision, { allowed: false }>
): void {
  if (!cap.holdExceedsCap) return;
  log.error("A run larger than the spend cap was refused", {
    scope: cap.scope,
    ...cap.holdExceedsCap,
  });
}

/** Admission's answer when the workspace could pay and the deployment cannot. */
function spendCapRefusal(
  decision: QuotaCheckResult,
  cap: Extract<SpendCapDecision, { allowed: false }>
): QuotaAdmission {
  if (cap.holdExceedsCap) {
    const usd = (micros: number) => `$${(micros / 1e6).toFixed(4)}`;
    const reason = `This run's worst case (${usd(cap.holdExceedsCap.holdMicros)}) is larger than the deployment's ${cap.scope} cap (${usd(cap.holdExceedsCap.capMicros)}): raise the cap, or lower what one run may hold (its steps, its output limit).`;
    return {
      ...decision,
      allowed: false,
      code: "spend_cap_reached",
      reason,
      usingTrialCredits: false,
    };
  }
  return {
    ...decision,
    allowed: false,
    code: "spend_cap_reached",
    reason:
      cap.scope === "daily"
        ? `The deployment's daily spend cap is reached; it resets at ${cap.retryAt?.toISOString()}.`
        : "The deployment's total spend cap is reached.",
    retryAt: cap.retryAt,
    usingTrialCredits: false,
  };
}

/**
 * Read-only estimate of whether a workspace could run a turn on
 * `modelId` — or pay a fixed `amount` — right now. Nothing is locked or
 * written, and outstanding reservations are NOT subtracted, so two
 * estimates can both say yes against one balance — this is for
 * dashboards and previews and must never gate a run. Use `reserveQuota`
 * for that.
 */
export async function estimateQuota(
  workspaceId: string,
  options?: { modelId?: string; amount?: Money; providerCost?: Money }
): Promise<QuotaEstimate> {
  try {
    const price = priceOf(options);
    const decision = decideQuota(await readPools(workspaceId), price, 0);
    if (!decision.allowed) return decision;
    const cap = await estimateUnderSpendCap(
      providerHoldOf(price, options?.providerCost)
    );
    return cap.allowed ? decision : spendCapRefusal(decision, cap);
  } catch (error) {
    if (error instanceof BillingNotConfiguredError) return notConfigured();
    throw error;
  }
}

/**
 * `estimateQuota` for each of several models, keyed by model id, from
 * one read of the workspace's balances and one of the deployment's
 * spend: what a page asks when its picker offers a list. A model with
 * no registered price is refused in its own entry (`unknown_model`) and
 * fails no other. As much an estimate as `estimateQuota` is.
 */
export async function estimateQuotaForModels(
  workspaceId: string,
  modelIds: readonly string[]
): Promise<Record<string, QuotaEstimate>> {
  const ids = [...new Set(modelIds)];
  if (ids.length === 0) return {};
  try {
    const [pools, underCap] = await Promise.all([
      readPools(workspaceId),
      spendCapEstimator(),
    ]);
    return Object.fromEntries(
      ids.map((modelId) => {
        const price = priceOf({ modelId });
        const decision = decideQuota(pools, price, 0);
        if (!decision.allowed) return [modelId, decision];
        const cap = underCap(providerHoldOf(price));
        return [
          modelId,
          cap.allowed ? decision : spendCapRefusal(decision, cap),
        ];
      })
    );
  } catch (error) {
    if (error instanceof BillingNotConfiguredError) {
      return Object.fromEntries(ids.map((id) => [id, notConfigured()]));
    }
    throw error;
  }
}

/**
 * Atomic admission: decide, and hold the worst-case cost, in one step.
 *
 * Cost-based enforcement: the plan grants a monthly allowance, top-ups
 * land in `credit_balances`, and a trial is a separate grant used last.
 * The request is refused when the remaining total is below the
 * worst-case cost of one turn on the chosen model — or below `amount`,
 * for a fixed charge — so a single expensive turn cannot push a
 * workspace into the red.
 *
 * The decision runs in a transaction serialized per workspace by
 * `pg_advisory_xact_lock`. Balances are read only after the lock is
 * held — settlement takes the same lock, so no charge can land between
 * the snapshot and the reservation — the sum of other active, unexpired
 * reservations is subtracted, and a reservation for this request's
 * worst-case estimate is inserted before `allowed: true` is returned.
 * `recordTokenUsage` settles the reservation by `requestId`; abandoned
 * reservations stop counting after RESERVATION_TTL_MS.
 *
 * A refusal carries a stable `code` (`QuotaRefusalCode`) for transports
 * to map; `reason` is the human-readable form.
 */
export async function reserveQuota(
  workspaceId: string,
  options: {
    modelId?: string;
    amount?: Money;
    workload?: Workload;
    requestId: string;
    /** What a fixed `amount` costs the provider, held against a spend cap. */
    providerCost?: Money;
    /**
     * `platform`: the deployment pays. The workspace's pools are not
     * read and nothing of them is held; only the provider's worst case
     * is, against the spend cap, which can still refuse the run.
     */
    billTo?: ExecutionPayer;
  }
): Promise<QuotaAdmission> {
  const price = priceOf(options);
  const { requestId } = options;
  if (!requestId) {
    throw new Error("reserveQuota requires a requestId to reserve against.");
  }

  // Read before the transaction: a settings cache miss inside it would
  // take a second connection while this one waits, and a full pool of
  // admissions doing that waits forever.
  const settings = await getBillingSettings();

  try {
    return await db.transaction(async (tx): Promise<QuotaAdmission> => {
      await lockWorkspace(tx, workspaceId);

      if (options.billTo === "platform") {
        return admitPlatformRun(tx, {
          workspaceId,
          requestId,
          price,
          providerCost: options.providerCost,
          currency: settings.currency,
        });
      }

      // Only now read the balances: every settlement holds this same
      // lock for the duration of its writes, so what we read here cannot
      // be consumed between this snapshot and our reservation.
      const pools = await readPools(workspaceId, tx, settings);

      const reservedRows = await tx
        .select({
          total: sql<number>`coalesce(sum(${creditReservations.estimatedMicros}), 0)`,
        })
        .from(creditReservations)
        .where(
          and(
            eq(creditReservations.workspaceId, workspaceId),
            eq(creditReservations.status, "active"),
            gt(creditReservations.expiresAt, new Date())
          )
        );
      const reservedMicros = Number(reservedRows[0]?.total ?? 0);

      const decision = decideQuota(pools, price, reservedMicros);
      if (!decision.allowed) return decision as QuotaAdmission;

      // The workspace can pay; can the deployment? Taken after the
      // workspace lock, the order every admission takes them in.
      const providerHold = providerHoldOf(price, options.providerCost);
      const cap = await admitUnderSpendCap(tx, providerHold);
      if (!cap.allowed) {
        logOversizedHold(cap);
        return spendCapRefusal(decision, cap);
      }

      await tx.insert(creditReservations).values({
        id: crypto.randomUUID(),
        workspaceId,
        requestId,
        estimatedMicros: decision.estimated?.amount ?? 0,
        providerEstimateMicros: providerHold,
        currency: decision.estimated?.currency ?? settings.currency,
        status: "active",
        expiresAt: new Date(Date.now() + RESERVATION_TTL_MS),
      });

      return { ...decision, allowed: true, reservedRequestId: requestId };
    });
  } catch (error) {
    if (error instanceof BillingNotConfiguredError) {
      return notConfigured() as QuotaAdmission;
    }
    // Nothing was read or written: the request may simply come back.
    if (isLockTimeout(error)) {
      return {
        ...notConfigured(),
        code: "workspace_busy",
        reason: WORKSPACE_BUSY_REASON,
        retryAt: busyRetryAt(),
      } as QuotaAdmission;
    }
    // An earlier attempt holds this key's reservation.
    if (isUniqueViolation(error)) throw requestIdTaken(requestId);
    throw error;
  }
}

/**
 * What admission answers for a run the platform pays for: nothing of
 * the workspace's was read, so nothing of it is reported, and the hold
 * on it is zero.
 */
function platformDecision(currency: string): QuotaCheckResult {
  return {
    allowed: true,
    billingMode: "subscription",
    usage: { used: 0, limit: 0, percentage: 0 },
    estimated: zero(currency),
    usingTrialCredits: false,
    graceActive: false,
  };
}

/**
 * The provider's worst case for a platform-paid run or step, or the
 * refusal for a model with no registered price: the platform's own
 * spend is not estimated by guessing either.
 */
function platformHoldOf(
  price: Price,
  providerCost?: Money
): { hold: number } | { code: "unknown_model"; reason: string } {
  try {
    return { hold: providerHoldOf(price, providerCost) };
  } catch (error) {
    if (!(error instanceof UnknownModelError)) throw error;
    return { code: "unknown_model", reason: error.message };
  }
}

/**
 * Admission for a run the platform pays for, inside admission's
 * transaction and under the workspace's lock: the spend cap decides,
 * and the reservation holds the provider's worst case and none of the
 * workspace's money.
 */
async function admitPlatformRun(
  tx: SettlementTx,
  run: {
    workspaceId: string;
    requestId: string;
    price: Price;
    providerCost?: Money;
    currency: string;
  }
): Promise<QuotaAdmission> {
  const decision = platformDecision(run.currency);
  const held = platformHoldOf(run.price, run.providerCost);
  if ("code" in held) {
    return { ...decision, allowed: false, estimated: undefined, ...held };
  }
  const cap = await admitUnderSpendCap(tx, held.hold);
  if (!cap.allowed) {
    logOversizedHold(cap);
    return spendCapRefusal(decision, cap);
  }
  await tx.insert(creditReservations).values({
    id: crypto.randomUUID(),
    workspaceId: run.workspaceId,
    requestId: run.requestId,
    estimatedMicros: 0,
    providerEstimateMicros: held.hold,
    currency: run.currency,
    status: "active",
    expiresAt: new Date(Date.now() + RESERVATION_TTL_MS),
  });
  return { ...decision, allowed: true, reservedRequestId: run.requestId };
}

/**
 * The next step of a platform-paid run: its provider worst case joins
 * the hold if the spend cap has room, and the workspace's pools are not
 * asked.
 */
async function extendPlatformHold(
  tx: SettlementTx,
  step: { reservationId: string; price: Price; currency: string; now: Date }
): Promise<HoldExtensionResult> {
  const held = platformHoldOf(step.price);
  if ("code" in held) {
    return { allowed: false, ...held, usingTrialCredits: false };
  }
  const cap = await admitUnderSpendCap(tx, held.hold, step.now);
  if (!cap.allowed) {
    logOversizedHold(cap);
    const refused = spendCapRefusal(platformDecision(step.currency), cap);
    return {
      allowed: false,
      code: refused.code,
      reason: refused.reason,
      retryAt: refused.retryAt,
      usingTrialCredits: false,
    };
  }
  await tx
    .update(creditReservations)
    .set({
      providerEstimateMicros: sql`${creditReservations.providerEstimateMicros} + ${held.hold}`,
      expiresAt: new Date(step.now.getTime() + RESERVATION_TTL_MS),
    })
    .where(eq(creditReservations.id, step.reservationId));
  return {
    allowed: true,
    estimated: zero(step.currency),
    usingTrialCredits: false,
  };
}

/**
 * Grow the hold `reserveQuota` took for `requestId` by the worst case of
 * `workload` — the next step of a tool loop — under admission's rule:
 * the same workspace lock, the same pools, and every active, unexpired
 * reservation subtracted, this request's own included. Allowed, the
 * reservation's amount grows in that transaction, its expiry moves to
 * RESERVATION_TTL_MS from now, and settlement releases it whole;
 * refused, nothing is written.
 *
 * Refused as `hold_not_active` when the request has no active, unexpired
 * reservation to grow (settled, released, or RESERVATION_TTL_MS past
 * admission or its last extension).
 */
export async function extendReservation(
  workspaceId: string,
  options: {
    modelId?: string;
    workload?: Workload;
    requestId: string;
    /** The payer the run was admitted with. */
    billTo?: ExecutionPayer;
  }
): Promise<HoldExtensionResult> {
  const { requestId } = options;
  if (!requestId) {
    throw new Error("extendReservation requires the requestId it extends.");
  }
  const price = priceOf({
    modelId: options.modelId,
    workload: options.workload,
  });
  const settings = await getBillingSettings();

  try {
    return await db.transaction(async (tx): Promise<HoldExtensionResult> => {
      await lockWorkspace(tx, workspaceId);

      const now = new Date();
      const own = await tx
        .select({ id: creditReservations.id })
        .from(creditReservations)
        .where(
          and(
            eq(creditReservations.workspaceId, workspaceId),
            eq(creditReservations.requestId, requestId),
            eq(creditReservations.status, "active"),
            gt(creditReservations.expiresAt, now)
          )
        )
        .limit(1);
      if (!own[0]) {
        return {
          allowed: false,
          code: "hold_not_active",
          reason: "This request holds no active reservation to extend.",
          usingTrialCredits: false,
        };
      }

      if (options.billTo === "platform") {
        return extendPlatformHold(tx, {
          reservationId: own[0].id,
          price,
          currency: settings.currency,
          now,
        });
      }

      const pools = await readPools(workspaceId, tx, settings);
      const reservedRows = await tx
        .select({
          total: sql<number>`coalesce(sum(${creditReservations.estimatedMicros}), 0)`,
        })
        .from(creditReservations)
        .where(
          and(
            eq(creditReservations.workspaceId, workspaceId),
            eq(creditReservations.status, "active"),
            gt(creditReservations.expiresAt, now)
          )
        );
      const reservedMicros = Number(reservedRows[0]?.total ?? 0);

      const decision = decideQuota(pools, price, reservedMicros);
      if (!decision.allowed) {
        return {
          allowed: false,
          code: decision.code,
          reason: decision.reason,
          estimated: decision.estimated,
          usingTrialCredits: false,
        };
      }

      // The step's worst case is held against the deployment's cap as
      // admission's was, with this request's own hold already counted.
      const providerHold = providerHoldOf(price);
      const cap = await admitUnderSpendCap(tx, providerHold, now);
      if (!cap.allowed) {
        logOversizedHold(cap);
        const refused = spendCapRefusal(decision, cap);
        return {
          allowed: false,
          code: refused.code,
          reason: refused.reason,
          retryAt: refused.retryAt,
          usingTrialCredits: false,
        };
      }

      // A run still extending is alive: its hold keeps counting for
      // another RESERVATION_TTL_MS from this step.
      await tx
        .update(creditReservations)
        .set({
          estimatedMicros: sql`${creditReservations.estimatedMicros} + ${decision.estimated?.amount ?? 0}`,
          providerEstimateMicros: sql`${creditReservations.providerEstimateMicros} + ${providerHold}`,
          expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS),
        })
        .where(eq(creditReservations.id, own[0].id));

      return {
        allowed: true,
        estimated: decision.estimated,
        usingTrialCredits: decision.usingTrialCredits,
      };
    });
  } catch (error) {
    if (error instanceof BillingNotConfiguredError) {
      const refused = notConfigured();
      return {
        allowed: false,
        code: "billing_not_configured",
        reason: refused.reason,
        usingTrialCredits: false,
      };
    }
    if (isLockTimeout(error)) {
      return {
        allowed: false,
        code: "workspace_busy",
        reason: WORKSPACE_BUSY_REASON,
        retryAt: busyRetryAt(),
        usingTrialCredits: false,
      };
    }
    throw error;
  }
}

/**
 * @deprecated Removed in 2.0.0 (INTELLIGO_DEP0001). One name for two
 * behaviours: with `requestId` this is `reserveQuota` (atomic admission),
 * without it `estimateQuota` (a read-only estimate that must never gate a
 * run); call the one you mean.
 */
export async function checkQuota(
  workspaceId: string,
  options?: { modelId?: string; requestId?: string }
): Promise<QuotaCheckResult> {
  warnDeprecated(
    "INTELLIGO_DEP0001",
    "checkQuota is removed in 2.0.0; call reserveQuota to admit a run or estimateQuota for a read-only estimate."
  );
  return options?.requestId
    ? reserveQuota(workspaceId, {
        modelId: options.modelId,
        requestId: options.requestId,
      })
    : estimateQuota(workspaceId, { modelId: options?.modelId });
}

/**
 * How long an unsettled reservation keeps counting against the balance.
 * Must exceed the chat route's maxDuration (300s) so a still-streaming
 * request can't have its reservation expire under it.
 */
export const RESERVATION_TTL_MS = 10 * 60_000;

/**
 * Delete reservations that are settled or expired past the TTL.
 * Called from the cleanup cron. The admission sum already ignores
 * expired rows, so this is table hygiene, not correctness.
 */
export async function cleanupExpiredReservations(): Promise<number> {
  // UTC wall clock, as drizzle writes the naive `timestamp` columns; a
  // Date bound in raw SQL would arrive as the server's local time.
  const cutoff = new Date(Date.now() - RESERVATION_TTL_MS).toISOString();
  return deleteInBatches(
    creditReservations,
    sql`${creditReservations.status} = 'settled' OR ${creditReservations.expiresAt} < ${cutoff}::timestamp`
  );
}

/**
 * Release an admission hold without charging for it — the run failed
 * before producing usage. Marking it settled (rather than deleting)
 * keeps the row for the cleanup cron and for anyone reconstructing
 * what happened to a request.
 *
 * Idempotent: releasing an already-settled reservation is a no-op.
 */
export async function releaseReservation(
  requestId: string,
  workspaceId?: string
): Promise<void> {
  await db
    .update(creditReservations)
    .set({ status: "settled", settledAt: new Date() })
    .where(
      and(
        eq(creditReservations.requestId, requestId),
        eq(creditReservations.status, "active"),
        workspaceId
          ? eq(creditReservations.workspaceId, workspaceId)
          : undefined
      )
    );
}

/**
 * Keep a request's hold from lapsing while its run still works: the
 * hold expires a full {@link RESERVATION_TTL_MS} from now. A hold that
 * lapsed is no longer counted by admission or by the spend cap, so a
 * run longer than the TTL would otherwise let a second one in on the
 * same money. Changes nothing for a hold already settled or released.
 */
export async function renewReservation(
  requestId: string,
  workspaceId: string
): Promise<void> {
  await db
    .update(creditReservations)
    .set({ expiresAt: new Date(Date.now() + RESERVATION_TTL_MS) })
    .where(
      and(
        eq(creditReservations.requestId, requestId),
        eq(creditReservations.workspaceId, workspaceId),
        eq(creditReservations.status, "active")
      )
    );
}

// ---------------------------------------------------------------------------
// recordTokenUsage
// ---------------------------------------------------------------------------

/**
 * Record token consumption for an AI request and charge it.
 *
 * One transaction, serialized per workspace by the same advisory lock
 * `reserveQuota` takes for admission:
 *
 * 1. A request that already has a `usage_records` row was settled: its
 *    charge is returned and nothing is written again, so a retry, or
 *    `executions.reconcile()` racing a late settlement, charges once.
 * 2. Insert the `usage_records` row (the full charge, for reporting).
 * 3. Charge the plan allowance first: `monthly_usage.allowance_used_micros`
 *    grows by at most what is left of the allowance this period.
 * 4. Take the remainder in admission's order: the top-up balance up to
 *    what it holds, then the trial grant up to what it holds. A shortfall
 *    neither covers is recorded against the top-up, whose balance stops
 *    at zero. Each pool is debited only its own share, so
 *    `charged === plan + topup + trial` and no share is counted twice.
 * 5. Settle the admission reservation by `requestId`.
 *
 * The `monthly_usage`, `credit_balances` and `trial_credits` rows are
 * read `FOR UPDATE` and every decrement is SQL arithmetic, so nothing
 * here is read-modify-write in JavaScript. Pools in another currency
 * than the deployment's are left untouched.
 */
export async function recordTokenUsage(
  params: RecordUsageParams
): Promise<SettlementOutcome> {
  const settings = await getBillingSettings();

  // Exact in micros and carrying its currency: what the ledger's
  // `*_micros` columns and every surface that shows an amount read.
  const rate: BillingRate = {
    currency: settings.currency,
    usdRateMicros: settings.usdRateMicros,
    marginBp: settings.marginBp,
  };
  const { providerCost, charged } = chargeFor(
    params.model ?? "unknown",
    params.inputTokens ?? 0,
    params.outputTokens ?? 0,
    rate,
    {
      cacheReadTokens: params.cacheReadTokens,
      cacheWriteTokens: params.cacheWriteTokens,
    }
  );

  return settleCharge(params, {
    type: "ai_tokens",
    charged: chargedTo(params.billTo, charged),
    providerCost,
    rate,
  });
}

/**
 * Record and charge a fixed `amount` for one unit of work — the settling
 * half of a flat price, whose admission is `reserveQuota(ws, { amount })`.
 * The same transaction, pools and replay rule as `recordTokenUsage`: the
 * allowance first, then the top-up, then the trial; a second call for
 * the same `requestId` returns the first charge. The `usage_records`
 * row has type `fixed_charge`, no model and no tokens.
 */
export async function recordFixedCharge(params: {
  workspaceId: string;
  userId?: string | null;
  /** What was paid for, recorded as the row's agent. */
  capability: string;
  requestId: string;
  amount: Money;
  /**
   * The model the work ran on and its tokens, when it ran on one: the row
   * keeps them and their provider cost, so spend and margin on fixed-price
   * work stay visible. The charge is `amount` regardless.
   */
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /**
   * What the work cost the provider, in USD, when that is not its tokens
   * — a search API's per-call fee. Recorded instead of the tokens' cost.
   */
  providerCost?: Money;
  /** `platform`: the work is recorded with its provider cost and `amount` is not charged. */
  billTo?: ExecutionPayer;
  metadata?: Record<string, unknown>;
}): Promise<SettlementOutcome> {
  const settings = await getBillingSettings();
  assertChargeable(params.amount, settings.currency);
  const rate: BillingRate = {
    currency: settings.currency,
    usdRateMicros: settings.usdRateMicros,
    marginBp: settings.marginBp,
  };
  const inputTokens = params.inputTokens ?? 0;
  const outputTokens = params.outputTokens ?? 0;
  let providerCost: Money = zero("USD");
  if (params.providerCost) {
    // A fee the provider charges per call: what it was paid, whatever
    // tokens the work also spent.
    assertProviderCost(params.providerCost);
    providerCost = params.providerCost;
  } else if (params.model) {
    try {
      ({ providerCost } = chargeFor(
        params.model,
        inputTokens,
        outputTokens,
        rate
      ));
    } catch (error) {
      // The price is fixed; an unregistered model only leaves its cost
      // unknown, not the charge — said here, since the margin on this
      // work now reads as the whole price.
      if (!(error instanceof UnknownModelError)) throw error;
      log.warn(
        "Fixed-price work ran on an unregistered model; its cost is recorded as 0",
        {
          model: params.model,
          requestId: params.requestId,
        }
      );
    }
  }
  return settleCharge(
    {
      workspaceId: params.workspaceId,
      userId: params.userId ?? null,
      model: params.model ?? null,
      agent: params.capability,
      inputTokens,
      outputTokens,
      totalTokens: params.totalTokens ?? inputTokens + outputTokens,
      requestId: params.requestId,
      metadata: params.metadata,
      billTo: params.billTo,
    },
    {
      type: "fixed_charge",
      charged: chargedTo(params.billTo, params.amount),
      providerCost,
      rate,
    }
  );
}

type Charge = {
  type: "ai_tokens" | "fixed_charge";
  charged: Money;
  providerCost: Money;
  rate: BillingRate;
};

/** What the payer is charged for work worth `charged`: the platform's own work costs a workspace nothing. */
function chargedTo(billTo: ExecutionPayer | undefined, charged: Money): Money {
  return billTo === "platform" ? zero(charged.currency) : charged;
}

async function settleCharge(
  params: Omit<RecordUsageParams, "model"> & { model: string | null },
  { type, charged, providerCost, rate }: Charge
): Promise<SettlementOutcome> {
  const billTo = params.billTo === "platform" ? "platform" : undefined;

  const requestId =
    params.requestId ??
    (typeof params.metadata === "object" && params.metadata !== null
      ? ((params.metadata as Record<string, unknown>).requestId as
          string | undefined)
      : undefined) ??
    null;

  const settle = () =>
    db.transaction(async (tx) => {
      await lockWorkspace(tx, params.workspaceId);

      const prior = requestId
        ? await priorSettlement(
            tx,
            params.workspaceId,
            requestId,
            rate.currency
          )
        : null;
      if (prior) return prior;

      const usageId = crypto.randomUUID();
      await tx.insert(usageRecords).values({
        id: usageId,
        workspaceId: params.workspaceId,
        userId: params.userId || null,
        type,
        model: params.model,
        agent: params.agent,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        totalTokens: params.totalTokens,
        cacheReadTokens: params.cacheReadTokens ?? null,
        cacheWriteTokens: params.cacheWriteTokens ?? null,
        providerCostMicros: providerCost.amount,
        marginBp: rate.marginBp,
        usdRateMicros: rate.usdRateMicros,
        chargedMicros: charged.amount,
        currency: charged.currency,
        billTo: billTo ?? null,
        requestId,
        conversationId:
          typeof params.metadata === "object" && params.metadata !== null
            ? (((params.metadata as Record<string, unknown>).conversationId as
                string | undefined) ?? null)
            : null,
        metadata: params.metadata ? JSON.stringify(params.metadata) : null,
      });

      // A run the platform pays for leaves the workspace's period and
      // pools as they were: its row above is the whole record of it.
      const { plan, topup, trial, shortfall } =
        billTo === "platform"
          ? {
              plan: zero(rate.currency),
              topup: zero(rate.currency),
              trial: zero(rate.currency),
              shortfall: zero(rate.currency),
            }
          : await debitPools(tx, params, charged, rate);
      if (!isZero(shortfall)) {
        await recordShortfall(tx, usageId, params.metadata, shortfall);
      }

      // Settle the admission reservation so it stops counting against
      // the workspace's available balance.
      if (requestId) {
        await tx
          .update(creditReservations)
          .set({ status: "settled", settledAt: new Date() })
          .where(
            and(
              eq(creditReservations.requestId, requestId),
              eq(creditReservations.workspaceId, params.workspaceId)
            )
          );
      }

      // Last: with a cap registered every settlement in the deployment
      // writes today's one row, and its lock is held until commit. Here
      // that is the commit itself, not the rest of this transaction.
      await recordDeploymentSpend(tx, providerCost);

      return { charged, plan, topup, trial, replayed: false };
    });
  // The run has happened and its charge is owed: a lock that was not
  // free in time is waited for again, not given up on.
  const outcome = await withLockRetry(settle);

  // Nothing of the workspace's moved, so no threshold was crossed.
  if (outcome.replayed || billTo === "platform") return outcome;

  runInBackground(
    checkNotificationTriggers(params.workspaceId).catch((err) =>
      console.error("[Notifications] Error checking triggers:", err)
    )
  );

  return outcome;
}

type SettlementTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Debits `charged` from the workspace, inside its settlement: the plan
 * allowance first, then whatever the allowance did not fund in
 * admission's order.
 */
async function debitPools(
  tx: SettlementTx,
  params: Pick<RecordUsageParams, "workspaceId" | "totalTokens">,
  charged: Money,
  rate: BillingRate
): Promise<{ plan: Money; topup: Money; trial: Money; shortfall: Money }> {
  const periodStart = getCurrentPeriodStart();
  const periodEnd = getCurrentPeriodEnd();

  // The plan allowance funds the charge first. Make sure the period
  // row exists, lock it, and take only what is left of the allowance.
  const allowance = getPlanMonthlyAllowance(
    await getWorkspacePlanSlug(params.workspaceId, tx),
    rate.currency
  );

  await tx
    .insert(monthlyUsage)
    .values({
      id: crypto.randomUUID(),
      workspaceId: params.workspaceId,
      periodStart,
      periodEnd,
      tokensUsed: 0,
      allowanceUsedMicros: 0,
      currency: rate.currency,
      requestCount: 0,
    })
    .onConflictDoNothing({
      target: [monthlyUsage.workspaceId, monthlyUsage.periodStart],
    });

  const periodRows = await tx
    .select({
      allowanceUsedMicros: monthlyUsage.allowanceUsedMicros,
      currency: monthlyUsage.currency,
    })
    .from(monthlyUsage)
    .where(
      and(
        eq(monthlyUsage.workspaceId, params.workspaceId),
        eq(monthlyUsage.periodStart, periodStart)
      )
    )
    .for("update")
    .limit(1);

  // A period row in another currency leaves no allowance, as admission
  // reads it.
  const periodCurrency = periodRows[0]?.currency ?? rate.currency;
  const allowanceUsed =
    periodCurrency === rate.currency
      ? money(Number(periodRows[0]?.allowanceUsedMicros ?? 0), rate.currency)
      : allowance;
  const { plan, remainder } = allowanceShare(charged, allowance, allowanceUsed);

  await tx
    .update(monthlyUsage)
    .set({
      tokensUsed: sql`${monthlyUsage.tokensUsed} + ${params.totalTokens}`,
      allowanceUsedMicros: sql`${monthlyUsage.allowanceUsedMicros} + ${plan.amount}`,
      requestCount: sql`${monthlyUsage.requestCount} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(monthlyUsage.workspaceId, params.workspaceId),
        eq(monthlyUsage.periodStart, periodStart)
      )
    );

  const none = zero(rate.currency);
  const rest = isZero(remainder)
    ? { topup: none, trial: none, shortfall: none }
    : await debitRemainder(tx, params, remainder);
  return { plan, ...rest };
}

/**
 * The charge already recorded for this request, as a replay that debits
 * nothing; null when the request has not been settled.
 */
async function priorSettlement(
  tx: SettlementTx,
  workspaceId: string,
  requestId: string,
  fallbackCurrency: string
): Promise<(SettlementOutcome & { replayed: true }) | null> {
  const settled = await tx
    .select({
      chargedMicros: usageRecords.chargedMicros,
      currency: usageRecords.currency,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, workspaceId),
        eq(usageRecords.requestId, requestId),
        // A credit is not a settlement, whatever key it was given.
        ne(usageRecords.type, "credit")
      )
    )
    .limit(1);
  const prior = settled[0];
  if (!prior) return null;
  const currency = prior.currency ?? fallbackCurrency;
  return {
    charged: money(Number(prior.chargedMicros ?? 0), currency),
    plan: zero(currency),
    topup: zero(currency),
    trial: zero(currency),
    replayed: true,
  };
}

/**
 * Takes what the allowance did not fund in admission's order: the
 * top-up up to its balance, then the trial up to its grant. A shortfall
 * neither holds is recorded against the top-up, whose balance stops at
 * zero, so it stays visible in `total_used_micros`.
 */
async function debitRemainder(
  tx: SettlementTx,
  params: Pick<RecordUsageParams, "workspaceId" | "totalTokens">,
  remainder: Money
): Promise<{ topup: Money; trial: Money; shortfall: Money }> {
  const unit = remainder.currency;
  const balanceRow = await tx
    .select({ balanceMicros: creditBalances.balanceMicros })
    .from(creditBalances)
    .where(
      and(
        eq(creditBalances.workspaceId, params.workspaceId),
        eq(creditBalances.currency, unit)
      )
    )
    .for("update")
    .limit(1);
  const trialRow = await tx
    .select({ remainingMicros: trialCredits.remainingMicros })
    .from(trialCredits)
    .where(
      and(
        eq(trialCredits.workspaceId, params.workspaceId),
        eq(trialCredits.status, "active"),
        eq(trialCredits.currency, unit)
      )
    )
    .for("update")
    .limit(1);

  const held = (micros: number | null | undefined) =>
    money(Math.max(0, Number(micros ?? 0)), unit);

  const { topup, trial } = remainderShares(
    remainder,
    held(balanceRow[0]?.balanceMicros),
    trialRow[0] ? held(trialRow[0].remainingMicros) : null
  );

  if (!isZero(trial)) {
    await tx
      .update(trialCredits)
      .set({
        remainingMicros: sql`GREATEST(${trialCredits.remainingMicros} - ${trial.amount}, 0)`,
        usedMicros: sql`${trialCredits.usedMicros} + ${trial.amount}`,
        creditsRemaining: sql`GREATEST(${trialCredits.creditsRemaining} - ${params.totalTokens}, 0)`,
        creditsUsed: sql`${trialCredits.creditsUsed} + ${params.totalTokens}`,
        status: sql`CASE WHEN GREATEST(${trialCredits.remainingMicros} - ${trial.amount}, 0) <= 0 THEN 'depleted' ELSE ${trialCredits.status} END`,
        depletedAt: sql`CASE WHEN GREATEST(${trialCredits.remainingMicros} - ${trial.amount}, 0) <= 0 THEN NOW() ELSE ${trialCredits.depletedAt} END`,
      })
      .where(
        and(
          eq(trialCredits.workspaceId, params.workspaceId),
          eq(trialCredits.status, "active")
        )
      );
  }
  if (!isZero(topup)) {
    await tx
      .update(creditBalances)
      .set({
        balanceMicros: sql`GREATEST(${creditBalances.balanceMicros} - ${topup.amount}, 0)`,
        totalUsedMicros: sql`${creditBalances.totalUsedMicros} + ${topup.amount}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(creditBalances.workspaceId, params.workspaceId),
          eq(creditBalances.currency, unit)
        )
      );
  }
  const unpaid = subtract(topup, held(balanceRow[0]?.balanceMicros));
  return { topup, trial, shortfall: isNegative(unpaid) ? zero(unit) : unpaid };
}

/**
 * Notes on a charge's own row how much of it no pool held, so a refund
 * of the charge gives back what was taken and no more.
 */
async function recordShortfall(
  tx: SettlementTx,
  usageId: string,
  metadata: unknown,
  shortfall: Money
): Promise<void> {
  const own =
    typeof metadata === "object" && metadata !== null
      ? (metadata as Record<string, unknown>)
      : {};
  await tx
    .update(usageRecords)
    .set({
      metadata: JSON.stringify({ ...own, shortfallMicros: shortfall.amount }),
    })
    .where(eq(usageRecords.id, usageId));
}

/**
 * Was this request already charged? Answers `executions.reconcile()`'s
 * question for a row stuck in `settling`: a `usage_records` row for
 * the request means settlement committed; none means it did not.
 */
export async function findSettlementByRequestId(
  workspaceId: string,
  requestId: string
): Promise<{ charged?: Money } | null> {
  const rows = await db
    .select({
      chargedMicros: usageRecords.chargedMicros,
      currency: usageRecords.currency,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, workspaceId),
        eq(usageRecords.requestId, requestId),
        // A credit is not a settlement, whatever key it was given.
        ne(usageRecords.type, "credit")
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return row.currency
    ? { charged: money(Number(row.chargedMicros ?? 0), row.currency) }
    : {};
}

// ---------------------------------------------------------------------------
// resetMonthlyQuota
// ---------------------------------------------------------------------------

/**
 * Reset monthly quota for a workspace.
 *
 * Called when invoice.paid webhook fires (subscription renewal).
 * Creates a new monthly_usage row for the current period with zeroed counters.
 * Uses ON CONFLICT DO NOTHING — if a row already exists for this period, no-op.
 * The old period row remains for historical reporting.
 */
export async function resetMonthlyQuota(workspaceId: string): Promise<void> {
  const periodStart = getCurrentPeriodStart();
  const periodEnd = getCurrentPeriodEnd();

  await db
    .insert(monthlyUsage)
    .values({
      id: crypto.randomUUID(),
      workspaceId,
      periodStart,
      periodEnd,
      tokensUsed: 0,
      requestCount: 0,
      // Named, not defaulted: the column default is the framework's,
      // the currency is the deployment's.
      currency: (await getBillingSettings()).currency,
    })
    .onConflictDoNothing({
      target: [monthlyUsage.workspaceId, monthlyUsage.periodStart],
    });
}

// ---------------------------------------------------------------------------
// getUsageSummary
// ---------------------------------------------------------------------------

/**
 * Get usage summary for dashboard display.
 *
 * Returns:
 * - currentPeriod: tokens used, request count, limit, percentage
 * - byModel: token breakdown per AI model
 * - byAgent: token breakdown per agent
 * - daily: daily token usage within date range
 */
export async function getUsageSummary(
  workspaceId: string,
  options?: { startDate?: Date; endDate?: Date }
): Promise<UsageSummary> {
  const startDate = options?.startDate ?? getCurrentPeriodStart();
  const endDate = options?.endDate ?? getCurrentPeriodEnd();

  const monthly = await getCurrentMonthlyUsage(workspaceId);

  const billing = await getWorkspaceBilling(workspaceId);
  const planSlug = billing.plan?.slug ?? "free";
  const messageLimit = getPlanMessageLimit(planSlug);
  const percentage =
    messageLimit > 0
      ? Math.round((monthly.requestCount / messageLimit) * 100)
      : 0;

  const byModelRows = await db
    .select({
      model: usageRecords.model,
      totalTokens: sql<number>`coalesce(sum(${usageRecords.totalTokens}), 0)`,
      requestCount: sql<number>`count(*)`,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, workspaceId),
        // Per model: work that ran on one, fixed-price work included;
        // not credits, and not work with no model.
        ne(usageRecords.type, "credit"),
        isNotNull(usageRecords.model),
        gte(usageRecords.recordedAt, startDate),
        lte(usageRecords.recordedAt, endDate)
      )
    )
    .groupBy(usageRecords.model);

  const byAgentRows = await db
    .select({
      agent: usageRecords.agent,
      totalTokens: sql<number>`coalesce(sum(${usageRecords.totalTokens}), 0)`,
      requestCount: sql<number>`count(*)`,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, workspaceId),
        // A credit is money given back, not a request.
        ne(usageRecords.type, "credit"),
        gte(usageRecords.recordedAt, startDate),
        lte(usageRecords.recordedAt, endDate)
      )
    )
    .groupBy(usageRecords.agent);

  const dailyRows = await db
    .select({
      date: sql<string>`to_char(${usageRecords.recordedAt}, 'YYYY-MM-DD')`,
      totalTokens: sql<number>`coalesce(sum(${usageRecords.totalTokens}), 0)`,
      requestCount: sql<number>`count(*)`,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, workspaceId),
        // A credit is money given back, not a request.
        ne(usageRecords.type, "credit"),
        gte(usageRecords.recordedAt, startDate),
        lte(usageRecords.recordedAt, endDate)
      )
    )
    .groupBy(sql`to_char(${usageRecords.recordedAt}, 'YYYY-MM-DD')`)
    .orderBy(sql`to_char(${usageRecords.recordedAt}, 'YYYY-MM-DD')`);

  return {
    currentPeriod: {
      tokensUsed: monthly.tokensUsed,
      requestCount: monthly.requestCount,
      limit: messageLimit,
      percentage,
    },
    byModel: byModelRows.map((r) => ({
      model: r.model ?? "unknown",
      totalTokens: Number(r.totalTokens),
      requestCount: Number(r.requestCount),
    })),
    byAgent: byAgentRows.map((r) => ({
      agent: r.agent ?? "unknown",
      totalTokens: Number(r.totalTokens),
      requestCount: Number(r.requestCount),
    })),
    daily: dailyRows.map((r) => ({
      date: r.date,
      totalTokens: Number(r.totalTokens),
      requestCount: Number(r.requestCount),
    })),
  };
}

// ---------------------------------------------------------------------------
// getQuotaThresholds
// ---------------------------------------------------------------------------

/**
 * Get quota threshold flags for notification triggering: the current
 * usage percentage and flags for the 80% and 100% thresholds.
 */
export async function getQuotaThresholds(workspaceId: string) {
  const monthly = await getCurrentMonthlyUsage(workspaceId);
  const billing = await getWorkspaceBilling(workspaceId);
  const planSlug = billing.plan?.slug ?? "free";
  const settings = await getBillingSettings();
  const allowance = getPlanMonthlyAllowance(planSlug, settings.currency);
  const used = Math.max(0, monthly.allowanceUsedMicros ?? 0);
  const percentage =
    allowance.amount > 0
      ? Math.min(100, Math.round((used / allowance.amount) * 100))
      : 0;

  return {
    percentage,
    warningThreshold: percentage >= 80,
    criticalThreshold: percentage >= 100,
    /**
     * The amounts behind the percentage, in micros of the deployment's
     * billing currency, so callers (the quota email) read them from the
     * one place that computes them.
     */
    usedMicros: used,
    limitMicros: allowance.amount,
  };
}

// Re-export types
export type {
  QuotaCheckResult,
  RecordUsageParams,
  UsageSummary,
} from "./quota-types";
