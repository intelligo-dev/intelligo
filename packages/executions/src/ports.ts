/**
 * Ports the execution lifecycle depends on. `executions` must not
 * import `billing`, so the lifecycle declares what it needs and the
 * composition root binds billing's implementations to it.
 *
 * Both ports are optional: with neither bound, executions still record
 * the lifecycle, they just don't gate or charge. That is what the
 * reference app and any non-metered capability want.
 */

import type { Money } from "@intelligo-dev/core/money";

import type { Workload } from "./pricing";

export type EntitlementDecision = {
  allowed: boolean;
  /**
   * Stable, machine-readable refusal code from the entitlement port
   * (e.g. billing's `insufficient_credits`), for transports to map to a
   * status and to localize. Opaque to the lifecycle.
   */
  code?: string;
  /** Human-readable refusal, surfaced to the caller and recorded. */
  reason?: string;
  /** Worst-case charge held for this execution. */
  estimated?: Money;
  /** True when the hold came out of the trial grant. */
  usingTrialCredits?: boolean;
  /** When a refusal stops applying, if it does — a daily cap's reset. */
  retryAt?: Date;
};

/**
 * Who pays for a run. `workspace` (the default): its allowance and
 * credits are checked, held and charged. `platform`: the deployment
 * gives the work away — a welcome message, a nightly digest — so the
 * workspace's balance is neither checked nor touched, while the run is
 * still recorded against the workspace and its provider cost still
 * counts against a deployment's spend cap.
 */
export type ExecutionPayer = "workspace" | "platform";

export type EntitlementRequest = {
  workspaceId: string;
  userId?: string | null;
  capability: string;
  /** Correlates the hold with settlement. */
  requestId: string;
  /** Set when the platform pays; unset, the workspace does. */
  billTo?: ExecutionPayer;
  model?: string;
  /** What the run is expected to send; the model's hold scales with it. */
  workload?: Workload;
  /** A fixed price for the run: hold exactly this instead of a model's worst case. */
  price?: Money;
  /**
   * What a fixed-price run costs the provider, in USD — a search API's
   * per-call fee. Unset, a fixed-price run's cost is its tokens'.
   */
  providerCost?: Money;
};

/**
 * More of a running execution's hold, asked before work its admission
 * did not cover — the next step of a tool loop. `workload` is that work
 * alone, not the run so far.
 */
export type HoldExtensionRequest = {
  workspaceId: string;
  userId?: string | null;
  capability: string;
  /** The request whose hold grows. */
  requestId: string;
  /** The payer the run began with. */
  billTo?: ExecutionPayer;
  model?: string;
  workload?: Workload;
};

export type UsageSettlement = {
  workspaceId: string;
  userId?: string | null;
  requestId: string;
  capability: string;
  /** The payer the run began with: `platform` is recorded and charged nothing. */
  billTo?: ExecutionPayer;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Of `inputTokens`, those the provider read from its prompt cache; priced at the model's cache rate. */
  cacheReadTokens?: number;
  /** Of `inputTokens`, those the provider wrote to its prompt cache. */
  cacheWriteTokens?: number;
  usingTrialCredits: boolean;
  metadata?: Record<string, unknown>;
  /** The fixed price the run began with: charge this, not the tokens. */
  price?: Money;
  /** The provider cost the fixed-price run began with: record this, not the tokens'. */
  providerCost?: Money;
};

export type SettlementResult = {
  /** What the port actually charged. */
  charged?: Money;
};

export type SettlementQuery = {
  workspaceId: string;
  requestId: string;
};

export type ExecutionPorts = {
  /**
   * Decide whether this execution may run and hold the worst-case
   * cost. Called before the run; a refusal short-circuits it.
   */
  checkEntitlement?: (
    request: EntitlementRequest
  ) => Promise<EntitlementDecision>;

  /**
   * Add `workload`'s worst case to the hold admission took for
   * `requestId`, under the same rule as `checkEntitlement`: allowed only
   * when what the workspace has left, less every hold outstanding
   * (this run's own included), covers it. A refusal changes nothing,
   * and the run stops before that work. The grown hold is released
   * with the rest at settlement. Optional; without it a run begun
   * `stepwise` is held whole at admission instead.
   */
  extendHold?: (request: HoldExtensionRequest) => Promise<EntitlementDecision>;

  /**
   * Keep the hold admission took for `requestId` from lapsing: called
   * each time a run says it is alive (`progress()`). A hold that lapses
   * while its run still works stops counting against the balance, and a
   * second run is admitted on money the first will spend. Changes
   * nothing for a hold already settled or released. Optional; without
   * it a hold lasts as long as the port that took it decided.
   */
  keepHold?: (input: {
    workspaceId: string;
    requestId: string;
  }) => Promise<void>;

  /**
   * Record real usage and release the hold. Must be idempotent per
   * `requestId`: the lifecycle's compare-and-swap lets one complete()
   * through, but `reconcile()` re-runs settlement for a row stuck in
   * `settling`, and two reconciles — or a reconcile and a settlement
   * still in flight — can reach it for the same request. A second call
   * returns the first charge and debits nothing (billing's
   * `recordTokenUsage` does this under the workspace lock).
   */
  settleUsage?: (
    settlement: UsageSettlement
  ) => Promise<SettlementResult | void>;

  /**
   * Answer "was this request already charged?" for `reconcile()`: a
   * row stuck in `settling` may mean the charge never happened OR that
   * it committed and the process died before the final status flip.
   * Return the charge if one exists, null otherwise. Optional; without
   * it, reconcile cannot tell the two apart and leaves the row alone.
   */
  findSettlement?: (query: SettlementQuery) => Promise<SettlementResult | null>;

  /**
   * Release a hold without charging (run failed before producing
   * usage). Optional: when absent, the hold is left to expire.
   */
  releaseHold?: (input: {
    workspaceId: string;
    requestId: string;
  }) => Promise<void>;
};
