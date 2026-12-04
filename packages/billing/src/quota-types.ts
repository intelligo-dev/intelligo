import type { Money } from "@intelligo-dev/core/money";

export const GRACE_OVERAGE_PERCENTAGE = 0.05;

/**
 * Why admission refused. Stable, machine-readable; the `reason` string
 * beside it is for humans and may be localized by the transport.
 *
 * - `insufficient_credits` — some balance remains, but less than the
 *   worst-case cost of one turn on this model.
 * - `allowance_depleted` — nothing remains in any pool.
 * - `billing_not_configured` — no product/plans registered; nothing can
 *   be admitted until the composition root configures billing.
 * - `unknown_model` — the request named a model with no registered
 *   price. Admission cannot estimate what it would cost, so it refuses
 *   rather than admitting a request it has no way to bill. Like
 *   `billing_not_configured`, this is a deployment error surfaced as a
 *   refusal, so a transport can answer that the service is unavailable
 *   rather than ask the user to pay.
 */
export type QuotaRefusalCode =
  | "insufficient_credits"
  | "allowance_depleted"
  | "billing_not_configured"
  | "unknown_model"
  /** The deployment's spend cap (`registerSpendCap`), not the workspace's balance. */
  | "spend_cap_reached"
  /**
   * The workspace's lock was not free within `setWorkspaceLockTimeout`:
   * nothing was decided, and the same request may be sent again. Never
   * returned while no timeout is set.
   */
  | "workspace_busy";

export type QuotaCheckResult = {
  allowed: boolean;
  /** Set when `allowed` is false. */
  code?: QuotaRefusalCode;
  reason?: string;
  billingMode: "subscription" | "credit";
  usage: { used: number; limit: number; percentage: number };
  /** The top-up balance, in the deployment's billing currency. */
  creditBalance?: Money;
  /** The worst-case charge for one turn on the model asked about. */
  estimated?: Money;
  /** Plan allowance + top-up + trial, together. */
  remaining?: Money;
  usingTrialCredits: boolean;
  graceActive: boolean;
  /** Set when admission created a credit reservation for this request. */
  reservedRequestId?: string;
  /** When a refusal stops applying, if it does: a daily spend cap's reset. */
  retryAt?: Date;
};

/** A read-only estimate: never carries a reservation. */
export type QuotaEstimate = Omit<QuotaCheckResult, "reservedRequestId">;

/**
 * An atomic admission decision. When allowed, `reservedRequestId` is
 * the reservation settlement must release.
 */
export type QuotaAdmission =
  | (QuotaCheckResult & { allowed: true; reservedRequestId: string })
  | (QuotaCheckResult & { allowed: false; code: QuotaRefusalCode });

/**
 * What `extendReservation` decided. `hold_not_active`: the request has
 * no active, unexpired reservation to grow.
 */
export type HoldExtensionResult = {
  allowed: boolean;
  /** Set when `allowed` is false. */
  code?: QuotaRefusalCode | "hold_not_active";
  reason?: string;
  /** The worst case the extension added, or would have. */
  estimated?: Money;
  /** When a refusal stops applying, if it does: a daily spend cap's reset. */
  retryAt?: Date;
  /** True when only the trial grant covers the extension. */
  usingTrialCredits: boolean;
};

export type RecordUsageParams = {
  workspaceId: string;
  /** Who ran it; null for work no signed-in user started (a job, an anonymous request). */
  userId: string | null;
  model: string;
  agent: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Of `inputTokens`, those read from the provider's prompt cache; priced at the model's cache rate. */
  cacheReadTokens?: number;
  /** Of `inputTokens`, those written to the provider's prompt cache. */
  cacheWriteTokens?: number;
  metadata?: Record<string, unknown>;
  usingTrialCredits?: boolean;
  /**
   * `platform`: the deployment pays. The row records the tokens and the
   * provider cost with a charge of zero, and the workspace's allowance,
   * balance, trial and period counters are left as they were. Spelled
   * out here, not imported: this file stays a leaf a client can import.
   */
  billTo?: "workspace" | "platform";
  /**
   * Correlates this settlement with the credit reservation created at
   * admission (checkQuota with the same requestId). Falls back to
   * metadata.requestId when omitted.
   */
  requestId?: string;
};

/**
 * What one settlement charged and which pools funded it.
 * `charged === plan + topup + trial`.
 */
export type SettlementOutcome = {
  /**
   * What the turn charged: `charged === plan + topup + trial`, except on
   * a replay, where the pools are zero because nothing was debited again.
   */
  charged: Money;
  /** Funded by this period's plan allowance. */
  plan: Money;
  /** Debited from the top-up balance. */
  topup: Money;
  /** Debited from the trial grant. */
  trial: Money;
  /** True when the request had already been settled and this call wrote nothing. */
  replayed: boolean;
};

export type UsageSummary = {
  currentPeriod: {
    tokensUsed: number;
    requestCount: number;
    limit: number;
    percentage: number;
  };
  byModel: Array<{ model: string; totalTokens: number; requestCount: number }>;
  byAgent: Array<{ agent: string; totalTokens: number; requestCount: number }>;
  daily: Array<{ date: string; totalTokens: number; requestCount: number }>;
};
