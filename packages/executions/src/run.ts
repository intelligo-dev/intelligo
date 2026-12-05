/**
 * The shapes the execution lifecycle takes and returns: what `begin()`
 * is given, the run handle it hands back (and the one a refusal gets),
 * and what `reconcile()` did.
 */

import type { Money } from "@intelligo-dev/core/money";

import type { ExecutionPayer } from "./ports";
import { PROVIDER_CURRENCY, type Workload } from "./pricing";

/**
 * Row lifecycle. `settling` is non-terminal and deliberate: it marks
 * the window where usage is being charged, so a second complete() or a
 * racing fail() cannot re-enter it, and a settlement that dies mid-way
 * leaves a state the stale sweep reports rather than a row that claims
 * success for usage nobody recorded.
 */
export type ExecutionStatus =
  "running" | "settling" | "succeeded" | "failed" | "refused";

export type BeginExecutionInput = {
  workspaceId: string;
  userId?: string | null;
  /** Product-defined verb, e.g. "support.reply". */
  capability: string;
  /** Supply to reuse an existing correlation id; generated otherwise. */
  requestId?: string;
  /** Model the caller intends to use — informs the entitlement hold. */
  model?: string;
  /**
   * The prompt's size and the model calls the run may make, so the hold
   * covers this run rather than a one-call default.
   */
  workload?: Workload;
  /**
   * Hold the workload's first step only, and grow the hold one step at a
   * time with `run.extend()` before each next one, so a run is admitted
   * on what its first call can cost rather than on every step it may
   * take. Needs the `extendHold` port; without it the whole workload is
   * held at admission, as when this is unset.
   */
  stepwise?: boolean;
  /**
   * The work already ran and its tokens are spent — another model a tool
   * called mid-turn. Admission is skipped, since refusing cannot unspend
   * them, nothing is held, and `complete()` charges the usage.
   */
  alreadySpent?: boolean;
  /**
   * A fixed price for this unit of work — a report, an export — instead
   * of its tokens' price: entitlement holds exactly this, completion
   * charges it, failure releases it. For work priced by what it turns
   * out to be (minutes, pages, images), this is the most it can cost,
   * and `complete({ charge })` settles the measured amount.
   */
  price?: Money;
  /**
   * What a fixed-price run costs the provider, in USD — a search API's
   * per-call fee — when that is not its tokens. Recorded as the run's
   * provider cost and held against a deployment's spend cap. Only with
   * `price`.
   */
  providerCost?: Money;
  /**
   * Who pays: the workspace (the default) or the platform. A run the
   * platform pays for is admitted whatever the workspace has left, holds
   * and debits nothing of the workspace's, and is recorded with a charge
   * of zero and its real provider cost, which a deployment's spend cap
   * still counts and can refuse. The run stays the workspace's: it is
   * on its execution list and its usage records.
   */
  billTo?: ExecutionPayer;
  metadata?: Record<string, unknown>;
};

/** The payer as the row and the ports carry it: unset when the workspace pays. */
export function payerOf(billTo: unknown): "platform" | undefined {
  if (billTo === undefined || billTo === null || billTo === "workspace") {
    return undefined;
  }
  if (billTo === "platform") return "platform";
  throw new Error(
    `billTo is "workspace" or "platform", not ${JSON.stringify(billTo)}.`
  );
}

export type CompleteExecutionInput = {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    /** Of `inputTokens`, those read from the provider's prompt cache. */
    cacheReadTokens?: number;
    /** Of `inputTokens`, those written to the provider's prompt cache. */
    cacheWriteTokens?: number;
  };
  model?: string;
  metadata?: Record<string, unknown>;
  /**
   * What a run begun with `price` is charged, once the work has been
   * measured: minutes transcribed, pages read, images made. `price` was
   * held as the most the run could cost; this is charged instead and the
   * rest of the hold is released. In the price's currency, a positive
   * whole number of micros, no more than the price. Unset, the run is
   * charged the price it began with. Work that came to nothing is a
   * `fail()`, which charges nothing and releases the whole hold.
   */
  charge?: Money;
  /**
   * What the provider was paid for the measured work, in USD, on a run
   * begun with `providerCost`: recorded instead of it, and no more than
   * it, since that is what a deployment's spend cap held.
   */
  providerCost?: Money;
};

/**
 * What a run settles at: the price and provider cost it began with, or
 * the ones it measured. Throws on a measurement the hold does not
 * cover, before anything is claimed or charged, so the run stays open
 * for a completion that stands. An amount is never clamped to fit:
 * charging less than was measured is a decision, not a correction.
 */
export function measuredSettlement(
  begun: Pick<BeginExecutionInput, "price" | "providerCost">,
  measured: Pick<CompleteExecutionInput, "charge" | "providerCost">
): { price?: Money; providerCost?: Money } {
  const { charge, providerCost } = measured;
  if (charge) {
    if (!begun.price) {
      throw new Error(
        "charge is the measured cost of a fixed-price run; this run began without a price, so nothing was held for it."
      );
    }
    if (charge.currency !== begun.price.currency) {
      throw new Error(
        `charge is in ${begun.price.currency}, the currency of the price that was held, not ${charge.currency}.`
      );
    }
    if (!Number.isSafeInteger(charge.amount) || charge.amount <= 0) {
      throw new Error(
        `charge is a positive whole number of micros, not ${charge.amount}; work that came to nothing ends with fail(), which releases the hold.`
      );
    }
    if (charge.amount > begun.price.amount) {
      throw new Error(
        `charge of ${charge.amount} micros is more than the ${begun.price.amount} held for the run; begin with a price that covers the most it can cost.`
      );
    }
  }
  if (providerCost) {
    if (!begun.providerCost) {
      throw new Error(
        "providerCost at completion replaces the one the run began with; this run began without a provider cost."
      );
    }
    assertProviderCost(providerCost);
    if (providerCost.amount > begun.providerCost.amount) {
      throw new Error(
        `providerCost of ${providerCost.amount} micros is more than the ${begun.providerCost.amount} held for the run.`
      );
    }
  }
  return {
    price: charge ?? begun.price,
    providerCost: providerCost ?? begun.providerCost,
  };
}

export type ExecutionRun = {
  id: string;
  requestId: string;
  /** False when entitlement refused; complete()/fail() are then no-ops. */
  allowed: boolean;
  /** Stable refusal code from the entitlement port; set when allowed is false. */
  code?: string;
  /** Set when allowed is false. */
  reason?: string;
  /** The hold entitlement took for this run. */
  estimated?: Money;
  /** On a refusal: when it stops applying, if the entitlement port knows. */
  retryAt?: Date;
  /** True once admission or any extension was covered only by the trial grant. */
  usingTrialCredits: boolean;
  complete(input?: CompleteExecutionInput): Promise<void>;
  fail(input: { error: unknown }): Promise<void>;
  /**
   * The usage spent so far, written onto the row while it is still
   * `running` — after each model call of a multi-step run. Nothing is
   * charged; it is what `reconcile()` settles if the process dies
   * before `complete()`. Optional, so a hand-built handle need not
   * implement it.
   */
  progress?(input: { usage: CompleteExecutionInput["usage"] }): Promise<void>;
  /**
   * Grow the hold before work admission did not cover — the next step
   * of a run begun `stepwise`. `workload` is that work alone. A refusal
   * holds nothing more, and the caller stops before the work; the run
   * itself stays open and settles what it spent. Allowed without
   * holding anything when no `extendHold` port is bound, when the run
   * has a fixed price, or was begun as already spent. Optional, so a
   * hand-built handle need not implement it.
   */
  extend?(input: { workload?: Workload }): Promise<HoldExtension>;
};

/** What `run.extend()` decided. */
export type HoldExtension = {
  allowed: boolean;
  /** Stable refusal code from the port; set when allowed is false. */
  code?: string;
  /** Set when allowed is false. */
  reason?: string;
  /** What this extension added to the hold. */
  estimated?: Money;
  /** On a refusal: when it stops applying, if the port knows. */
  retryAt?: Date;
  /** True when only the trial grant covers this extension. */
  usingTrialCredits?: boolean;
};

/**
 * A fixed-price run's provider cost is what the provider was paid: US
 * dollars, a whole number of micros, zero or more. The price beside it
 * is in the deployment's currency, so the two are easy to write alike,
 * and the row keeps the amount alone: one in another currency would be
 * recorded, and held against a spend cap, as that many dollars.
 */
export function assertProviderCost(cost: Money): void {
  if (cost.currency !== PROVIDER_CURRENCY) {
    throw new Error(
      `providerCost is in ${PROVIDER_CURRENCY}, what the provider was paid; ${cost.currency} cannot be recorded as one.`
    );
  }
  if (!Number.isSafeInteger(cost.amount) || cost.amount < 0) {
    throw new Error(
      `providerCost is a whole number of micros, zero or more, not ${cost.amount}.`
    );
  }
}

/**
 * The handle of a run entitlement refused: it carries the refusal, and
 * every method is a no-op, so a caller that ignores `allowed` charges
 * and holds nothing.
 */
export function refusedRun(
  run: { id: string; requestId: string; usingTrialCredits: boolean },
  decision: {
    code?: string;
    reason?: string;
    estimated?: Money;
    retryAt?: Date;
  }
): ExecutionRun {
  return {
    ...run,
    allowed: false,
    code: decision.code,
    reason: decision.reason,
    estimated: decision.estimated,
    retryAt: decision.retryAt,
    async complete() {},
    async fail() {},
    async progress() {},
    async extend() {
      return {
        allowed: false,
        code: decision.code,
        reason: decision.reason ?? "refused",
      };
    },
  };
}

export type ReconcileResult =
  | {
      action: "noop";
      status: ExecutionStatus | "missing";
      reason?: string;
    }
  /** The ledger already held the charge; the row now says so. */
  | { action: "confirmed"; charged?: Money }
  /**
   * Settlement was re-run from the recorded usage — a stuck `settling`
   * row, or an abandoned `running` row that recorded its progress.
   */
  | { action: "settled"; charged?: Money }
  /** A stale `running` row was failed and its hold released. */
  | { action: "abandoned" };
