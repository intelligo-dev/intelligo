/**
 * Runs a native agent call inside an execution: opens it, settles usage from
 * whatever shape the provider reported, and releases the credit hold when the
 * run throws. For work outside the chat transport: a job, a route of the
 * product's own, a Mastra or AI SDK call. The result is typed structurally
 * and no runtime is imported.
 *
 * One request id is one attempt. A retried job begins a new execution
 * with a new id; passing an earlier attempt's `requestId` again throws
 * `request_id_taken`, which means that attempt exists and is settled or
 * will be reconciled, not that this one may charge under it.
 */

import type { Money } from "@intelligo-dev/core/money";

import { SettlementPendingError } from "./errors";
import type { Executions } from "./lifecycle";
import type { ExecutionPayer } from "./ports";
import type { Workload } from "./pricing";
import type { BeginExecutionInput } from "./run";

/**
 * The slice of a Mastra result the boundary reads. Deliberately
 * permissive: providers disagree about which usage fields they set,
 * and about whether they nest usage under `usage` at all.
 */
export type NativeUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** Older/other providers' spellings. */
  promptTokens?: number;
  completionTokens?: number;
  /**
   * The part of `inputTokens` the provider read from, and wrote to, its
   * prompt cache. A model's cache rates differ from its input rate, so
   * a run settled without these pays the full input price for tokens
   * the provider billed at a fraction of it.
   */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Mastra's spellings of the same two counts. */
  cachedInputTokens?: number;
  cacheCreationInputTokens?: number;
  /** The AI SDK's, nested. */
  inputTokenDetails?: {
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
};

export type NativeResult = {
  usage?: NativeUsage;
  /**
   * Usage across every step of a multi-step run. Mastra sets both, and
   * `usage` holds only the LAST step — so a tool loop that made five
   * model calls reports the fifth. Anything that reads `usage` alone
   * under-bills every agentic run it settles.
   */
  totalUsage?: NativeUsage;
  model?: string | { modelId?: string };
  [key: string]: unknown;
};

/**
 * Normalize the usage shapes providers actually emit.
 *
 * Prefers `totalUsage` — the whole run — and falls back to `usage` for
 * results that report one call and nothing else. Returns zeros when
 * nothing was reported; the caller decides whether an unreported turn
 * is free or charged a floor, because that is billing policy, not a
 * property of the run.
 */
export function readUsage(result: NativeResult | undefined) {
  const usage = result?.totalUsage ?? result?.usage ?? {};
  const inputTokens = usage.inputTokens ?? usage.promptTokens ?? 0;
  const outputTokens = usage.outputTokens ?? usage.completionTokens ?? 0;
  const cacheReadTokens =
    usage.cacheReadTokens ??
    usage.cachedInputTokens ??
    usage.inputTokenDetails?.cacheReadTokens;
  const cacheWriteTokens =
    usage.cacheWriteTokens ??
    usage.cacheCreationInputTokens ??
    usage.inputTokenDetails?.cacheWriteTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
    // Named only when reported: an absent count is "not told", which
    // settlement prices as uncached, and a zero is "none were cached".
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
  };
}

/** Providers report the model as a string or as an object with modelId. */
export function readModel(
  result: NativeResult | undefined
): string | undefined {
  const model = result?.model;
  if (typeof model === "string") return model;
  if (model && typeof model === "object") return model.modelId;
  return undefined;
}

/**
 * The model and metadata a run settles with. The model admission priced
 * wins: a runtime reports the provider's own id (unprefixed, often
 * dated), which the pricing registry has no entry for, and settling
 * against it would throw and leave the run unsettled. A reported id
 * that differs is kept in the metadata. With no model admitted, the
 * reported one is all there is.
 */
function settlement(
  options: Pick<RunWithExecutionOptions, "model" | "metadata">,
  result: NativeResult | undefined
): { model?: string; metadata?: Record<string, unknown> } {
  const reported = readModel(result);
  if (options.model === undefined) {
    return { model: reported, metadata: options.metadata };
  }
  return {
    model: options.model,
    metadata:
      reported !== undefined && reported !== options.model
        ? { ...options.metadata, reportedModel: reported }
        : options.metadata,
  };
}

export type RunWithExecutionOptions<T extends NativeResult = NativeResult> = {
  executions: Executions;
  workspaceId: string;
  userId?: string | null;
  /** Product-defined verb, e.g. "support.reply". */
  capability: string;
  /**
   * Model the run intends to use — sizes the credit hold, and is the
   * model the run is settled against, whatever id the result reports.
   */
  model?: string;
  /**
   * What the run is expected to send: the prompt's size, how many model
   * calls it may make, the most one call may write. Without it the hold
   * is one call's worth, which an agent that loops over tools outruns.
   */
  workload?: Workload;
  /**
   * `platform` for work the deployment gives away: the workspace's
   * balance is neither checked nor charged, and the run's provider cost
   * still counts against a spend cap. The workspace pays by default.
   */
  billTo?: ExecutionPayer;
  /**
   * A fixed price for the work instead of its tokens' price: held at
   * admission and charged at completion. With `measure`, the most the
   * work can cost.
   */
  price?: Money;
  /** What the priced work costs the provider, in USD, when that is not its tokens. Only with `price`. */
  providerCost?: Money;
  /**
   * Reads what the finished work comes to off its result — minutes
   * transcribed, pages read — for work begun with `price`: `charge` is
   * settled instead of the price, and the rest of the hold is released.
   * Neither may exceed what the run began with. Not called when the
   * work fails.
   */
  measure?: (result: T) => { charge?: Money; providerCost?: Money };
  requestId?: string;
  metadata?: Record<string, unknown>;
};

/** What the runners begin a run with: the options, less what only completion reads. */
function beginning<T extends NativeResult>(
  options: RunWithExecutionOptions<T>
): BeginExecutionInput {
  return {
    workspaceId: options.workspaceId,
    userId: options.userId,
    capability: options.capability,
    requestId: options.requestId,
    model: options.model,
    ...(options.workload ? { workload: options.workload } : {}),
    ...(options.price ? { price: options.price } : {}),
    ...(options.providerCost ? { providerCost: options.providerCost } : {}),
    billTo: options.billTo,
    metadata: options.metadata,
  };
}

export class ExecutionRefusedError extends Error {
  readonly code = "EXECUTION_REFUSED";
  constructor(
    message: string,
    readonly executionId: string,
    /** The entitlement port's stable refusal code, when it gave one. */
    readonly reasonCode?: string
  ) {
    super(message);
    this.name = "ExecutionRefusedError";
  }
}

/**
 * Run a native call inside an execution.
 *
 * ```ts
 * const result = await runWithExecution(
 *   { executions, workspaceId, userId, capability: "support.reply" },
 *   () => supportAgent.generate(messages) // native Mastra, untouched
 * );
 * ```
 *
 * Throws {@link ExecutionRefusedError} when entitlement refuses, so a
 * refusal is impossible to mistake for a successful empty result. Any
 * error from the run itself is recorded and rethrown unchanged — the
 * caller still sees Mastra's own error.
 */
export async function runWithExecution<T extends NativeResult>(
  options: RunWithExecutionOptions<T>,
  run: () => Promise<T>
): Promise<T> {
  const execution = await options.executions.begin(beginning(options));

  if (!execution.allowed) {
    throw new ExecutionRefusedError(
      execution.reason ?? "Execution refused",
      execution.id,
      execution.code
    );
  }

  // Work with no steps to report says it is alive by the clock: the
  // hold is kept, and the sweep that settles abandoned runs leaves it.
  const alive = setInterval(() => {
    void execution.progress?.({ usage: undefined }).catch(() => undefined);
  }, ALIVE_EVERY_MS);
  alive.unref?.();

  let result: T;
  try {
    result = await run();
  } catch (error) {
    clearInterval(alive);
    await execution.fail({ error });
    throw error;
  }
  clearInterval(alive);

  try {
    await execution.complete({
      usage: readUsage(result),
      ...settlement(options, result),
      ...options.measure?.(result),
    });
  } catch (error) {
    // The run is claimed and its usage recorded; the charge is owed
    // and `reconcile()` settles it. The work is done, so its result is
    // returned: a caller that retried would pay for it twice.
    if (!(error instanceof SettlementPendingError)) throw error;
  }

  return result;
}

/**
 * How often a run with no steps of its own says it is alive. Well
 * inside both the ten minutes a hold lasts unrenewed and the ten after
 * which the maintenance sweep takes a silent run for abandoned.
 */
const ALIVE_EVERY_MS = 3 * 60_000;

/**
 * Streaming variant. A stream's usage is only known once it finishes,
 * so the caller gets the native stream immediately plus a `settle`
 * callback to invoke when it ends — and an `abort` for the paths where
 * it does not (client disconnect, timeout).
 *
 * Both are idempotent through the execution handle, so a route may
 * wire all of onFinish/onError/onAbort without racing itself.
 */
export async function streamWithExecution<T extends NativeResult>(
  // `measure` reads what `settle` was given, which need not be the stream.
  options: RunWithExecutionOptions,
  start: () => Promise<T>
): Promise<{
  stream: T;
  settle: (result?: NativeResult) => Promise<void>;
  abort: (error?: unknown) => Promise<void>;
  executionId: string;
  requestId: string;
}> {
  const execution = await options.executions.begin(beginning(options));

  if (!execution.allowed) {
    throw new ExecutionRefusedError(
      execution.reason ?? "Execution refused",
      execution.id,
      execution.code
    );
  }

  let stream: T;
  try {
    stream = await start();
  } catch (error) {
    await execution.fail({ error });
    throw error;
  }

  return {
    stream,
    executionId: execution.id,
    requestId: execution.requestId,
    settle: (result) =>
      execution.complete({
        usage: readUsage(result ?? stream),
        ...settlement(options, result ?? stream),
        ...options.measure?.(result ?? stream),
      }),
    abort: (error) =>
      execution.fail({ error: error ?? new Error("Stream aborted") }),
  };
}
