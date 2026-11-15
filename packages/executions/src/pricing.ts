/**
 * Model registry and execution cost accounting.
 *
 * A leaf: no database, no provider SDK. Its one import is
 * `@intelligo-dev/core/registry`, which is itself dependency-free, so
 * `@intelligo-dev/executions/pricing` is something a client bundle can
 * read a display name or a price from without pulling in Drizzle.
 *
 * The registry is open: a product registers any model it runs, and
 * `registerModels(DEFAULT_MODELS)` from the composition root registers
 * the shipped catalogue. Nothing self-registers. An id with no price
 * throws at the point where the price is needed, naming the id, rather
 * than billing at a guessed rate.
 */

import {
  convert,
  currency,
  money,
  MoneyError,
  type CurrencyCode,
  type Money,
} from "@intelligo-dev/core/money";
import { createRegistry } from "@intelligo-dev/core/registry";

export type ModelCapabilities = {
  thinking: boolean;
  toolCall: boolean;
  vision: boolean;
  webSearch: boolean;
  codeExec: boolean;
};

/**
 * What a model produces: text from a conversation, or vectors from text.
 * An embedding model is billed on input alone and never runs a chat turn.
 */
export type ModelKind = "chat" | "embedding";

export type ModelPricing = {
  /** Provider-prefixed id, e.g. `google/gemini-2.5-flash`. */
  id: string;
  /** Default `"chat"`. */
  kind?: ModelKind;
  provider: string;
  /** The id the provider's own SDK expects, which is often dated. */
  model: string;
  displayName: string;
  /** USD per million input tokens, as the provider quotes it. */
  costPerMInputTokens: number;
  /** USD per million output tokens; 0 for an embedding model. */
  costPerMOutputTokens: number;
  /** USD per million input tokens read from the provider's prompt cache; the input price when unset. */
  costPerMCacheReadInputTokens?: number;
  /** USD per million input tokens written to the provider's prompt cache; the input price when unset. */
  costPerMCacheWriteInputTokens?: number;
  /**
   * The ceiling on streamed output used for worst-case pre-request
   * estimation; 0 for an embedding model, which writes no tokens.
   */
  maxOutputTokens: number;
  /** All false for an embedding model. */
  capabilities: ModelCapabilities;
};

/** A provider-prefixed model id; any string, because the registry is open. */
export type ModelId = string;

export class UnknownModelError extends Error {
  readonly code = "unknown_model";
  readonly modelId: string;
  constructor(modelId: string, registered: readonly string[]) {
    super(
      `No price registered for model "${modelId}". ` +
        `Registered: ${registered.length > 0 ? registered.join(", ") : "none"}. ` +
        `Call registerModels(DEFAULT_MODELS) — or your own catalogue — from the composition root.`
    );
    this.name = "UnknownModelError";
    this.modelId = modelId;
  }
}

const models = createRegistry<ModelPricing>("executions/model-pricing");

/** Register (or replace) one model's price and capabilities. */
export function registerModel(pricing: ModelPricing): void {
  models.set(pricing.id, pricing);
}

export function registerModels(pricings: readonly ModelPricing[]): void {
  for (const pricing of pricings) registerModel(pricing);
}

export function getModelPricing(modelId: string): ModelPricing | undefined {
  return models.get(modelId);
}

/** A registered model's kind; `"chat"` when its pricing names none. */
export function modelKind(pricing: ModelPricing): ModelKind {
  return pricing.kind ?? "chat";
}

export function isModelRegistered(modelId: string): boolean {
  return models.has(modelId);
}

export function listModels(): readonly ModelPricing[] {
  return [...models.values()];
}

export function registeredModelIds(): readonly string[] {
  return [...models.keys()];
}

/** For tests composing a fresh root. */
export function clearModels(): void {
  models.clear();
}

const NO_CAPABILITIES: ModelCapabilities = {
  thinking: false,
  toolCall: false,
  vision: false,
  webSearch: false,
  codeExec: false,
};

/**
 * The catalogue the framework ships, as data.
 *
 * Prices are the providers' published USD rates and go stale; a
 * deployment that cares about the third decimal should register its own
 * contracted rates over these.
 */
export const DEFAULT_MODELS: readonly ModelPricing[] = [
  {
    id: "google/gemini-2.5-flash",
    provider: "google",
    model: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    costPerMInputTokens: 0.3,
    costPerMOutputTokens: 2.5,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "google/gemini-2.5-pro",
    provider: "google",
    model: "gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro",
    costPerMInputTokens: 1.25,
    costPerMOutputTokens: 10,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "openai/gpt-5-mini",
    provider: "openai",
    model: "gpt-5-mini",
    displayName: "GPT-5 Mini",
    costPerMInputTokens: 0.25,
    costPerMOutputTokens: 2.0,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: false,
      codeExec: false,
    },
  },
  {
    id: "openai/gpt-5.4-mini",
    provider: "openai",
    model: "gpt-5.4-mini",
    displayName: "GPT-5.4 Mini",
    costPerMInputTokens: 0.75,
    costPerMOutputTokens: 4.5,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "openai/o4-mini",
    provider: "openai",
    model: "o4-mini",
    displayName: "o4-mini",
    costPerMInputTokens: 1.1,
    costPerMOutputTokens: 4.4,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "anthropic/claude-sonnet-4-6",
    provider: "anthropic",
    model: "claude-sonnet-4-6-20260214",
    displayName: "Claude Sonnet 4.6",
    costPerMInputTokens: 3.0,
    costPerMOutputTokens: 15.0,
    costPerMCacheReadInputTokens: 0.3,
    costPerMCacheWriteInputTokens: 3.75,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    // Priced for prompts of 100K tokens or fewer. Above that Anthropic
    // charges $0.50 / $2.50, which one flat rate cannot express: a
    // product that sends longer prompts registers its own entry at the
    // higher rate rather than under-bill them.
    id: "anthropic/claude-haiku-5-5",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    displayName: "Claude Haiku 5.5",
    costPerMInputTokens: 0.1,
    costPerMOutputTokens: 0.5,
    costPerMCacheReadInputTokens: 0.01,
    costPerMCacheWriteInputTokens: 0.125,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "anthropic/claude-sonnet-5-5",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    displayName: "Claude Sonnet 5.5",
    costPerMInputTokens: 2.0,
    costPerMOutputTokens: 10.0,
    costPerMCacheReadInputTokens: 0.2,
    costPerMCacheWriteInputTokens: 2.5,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "anthropic/claude-opus-5-5",
    provider: "anthropic",
    model: "claude-opus-5-5",
    displayName: "Claude Opus 5.5",
    costPerMInputTokens: 4.0,
    costPerMOutputTokens: 20.0,
    costPerMCacheReadInputTokens: 0.2,
    costPerMCacheWriteInputTokens: 5.0,
    maxOutputTokens: 8_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: true,
    },
  },
  {
    id: "openai/text-embedding-3-small",
    kind: "embedding",
    provider: "openai",
    model: "text-embedding-3-small",
    displayName: "text-embedding-3-small",
    costPerMInputTokens: 0.02,
    costPerMOutputTokens: 0,
    maxOutputTokens: 0,
    capabilities: NO_CAPABILITIES,
  },
  {
    id: "openai/text-embedding-3-large",
    kind: "embedding",
    provider: "openai",
    model: "text-embedding-3-large",
    displayName: "text-embedding-3-large",
    costPerMInputTokens: 0.13,
    costPerMOutputTokens: 0,
    maxOutputTokens: 0,
    capabilities: NO_CAPABILITIES,
  },
  {
    id: "google/gemini-embedding-001",
    kind: "embedding",
    provider: "google",
    model: "gemini-embedding-001",
    displayName: "Gemini Embedding",
    costPerMInputTokens: 0.15,
    costPerMOutputTokens: 0,
    maxOutputTokens: 0,
    capabilities: NO_CAPABILITIES,
  },
];

/** The price of a model, or a loud failure naming the id. */
function requireModel(modelId: string): ModelPricing {
  const pricing = models.get(modelId);
  if (!pricing) throw new UnknownModelError(modelId, registeredModelIds());
  return pricing;
}

/** Providers quote in USD; every cost in this module starts there. */
export const PROVIDER_CURRENCY: CurrencyCode = currency("USD");

/**
 * What the provider charges for this call, in USD.
 *
 * A price quoted per million tokens is, per token, that many millionths
 * of a dollar — so the micros are `tokens × price`. The price is scaled
 * to an integer first, because `100 × 1.1` in floating point is
 * `110.00000000000001` and would round up to a micro nobody used.
 * Fractions of a micro round up, which keeps the cheapest models from
 * pricing a real call at nothing.
 *
 * `cache` names the part of `inputTokens` the provider read from or
 * wrote to its prompt cache, priced at the model's cache rates. The
 * counts are clamped to the input, so a provider that reports them
 * outside it never prices more tokens than were sent.
 *
 * @throws {UnknownModelError} when the id has no registered price.
 */
export function providerCost(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  cache: CachedInput = {}
): Money {
  const config = requireModel(modelId);
  const scaled = (price: number) => Math.round(price * PRICE_SCALE);
  const read = clamp(cache.cacheReadTokens, inputTokens);
  const write = clamp(cache.cacheWriteTokens, inputTokens - read);
  const input = config.costPerMInputTokens;
  return money(
    Math.ceil(
      ((inputTokens - read - write) * scaled(input) +
        read * scaled(config.costPerMCacheReadInputTokens ?? input) +
        write * scaled(config.costPerMCacheWriteInputTokens ?? input) +
        outputTokens * scaled(config.costPerMOutputTokens)) /
        PRICE_SCALE
    ),
    PROVIDER_CURRENCY
  );
}

/** The part of a call's input the provider served from, or wrote to, its prompt cache. */
export type CachedInput = {
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

function clamp(count: number | undefined, limit: number): number {
  return Math.min(Math.max(0, count ?? 0), Math.max(0, limit));
}

/** Prices carry at most six decimals of a dollar per million tokens. */
const PRICE_SCALE = 1_000_000;

/**
 * What a deployment bills in: its currency, what one USD costs in it
 * (micros, so `1_000_000` is a USD deployment and `920_000` a euro one
 * at 0.92), and the margin over provider cost in basis points of a
 * multiplier — `40_000` is 4×.
 *
 * Read per request from `billing_settings`; there is no ambient rate,
 * because a framework that guesses an exchange rate is inventing money.
 */
export type BillingRate = {
  currency: CurrencyCode;
  usdRateMicros: number;
  marginBp: number;
};

/**
 * `40_000` bp = 4× provider cost, the fallback margin when a
 * deployment's `billing_settings` row names none.
 *
 * INVARIANT — a 65% gross margin floor:
 *   gross_margin = 1 − 1/multiplier
 * Keeping gross_margin ≥ 0.65 means a multiplier ≥ 1/0.35 ≈ 2.857. At
 * 4× this yields 75%, leaving buffer above the floor for FX moves and
 * provider price rises. `pricing.test.ts` pins it.
 */
export const DEFAULT_MARGIN_BP = 40_000;

const BP_PER_MULTIPLE = 10_000;

/**
 * What a provider cost is charged at a rate: cost × margin, converted
 * into the deployment's currency at its own rate.
 *
 * Both steps round up, against a fraction that would otherwise be the
 * deployment's to eat on every request. The margin step adds under one
 * USD micro, which the conversion then scales by the rate, and the
 * conversion adds under one micro of its own: a charge is less than
 * `usdRateMicros / 1e6 + 1` micros over the exact cost × margin × rate.
 * In a USD deployment that is under two micros; at 3450 MNT to the
 * dollar, under 3451 micros, which is about 0.0035 MNT.
 *
 * Exported for audits: a usage record keeps its provider cost and the
 * rate it was billed at, and re-applying the rate to the cost must give
 * the recorded charge — re-pricing the model instead would use today's
 * price list.
 *
 * @throws {MoneyError} when the cost is not USD, or a USD deployment
 *   passes a rate that is not 1.
 */
export function applyRate(cost: Money, rate: BillingRate): Money {
  if (cost.currency !== PROVIDER_CURRENCY) {
    throw new MoneyError(
      "currency_mismatch",
      `A provider cost is ${PROVIDER_CURRENCY}; received ${cost.currency}.`
    );
  }
  const withMargin = money(
    Math.ceil((cost.amount * rate.marginBp) / BP_PER_MULTIPLE),
    PROVIDER_CURRENCY
  );
  return convert(withMargin, rate.currency, rate.usdRateMicros);
}

/**
 * Provider cost and what the reader is charged for it (`applyRate`).
 *
 * @throws {UnknownModelError} when the id has no registered price.
 * @throws {MoneyError} when a USD deployment passes a rate that is not 1.
 */
export function chargeFor(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  rate: BillingRate,
  cache: CachedInput = {}
): { providerCost: Money; charged: Money } {
  const cost = providerCost(modelId, inputTokens, outputTokens, cache);
  return { providerCost: cost, charged: applyRate(cost, rate) };
}

/**
 * What a run is expected to send, when the caller knows: the prompt's
 * size in tokens, how many model calls it may make (a tool loop calls
 * the model once per step, each with the prompt), and the most one
 * call may write.
 */
export type Workload = {
  inputTokens?: number;
  steps?: number;
  /**
   * The caller's own ceiling on what one call may write, such as the
   * `maxOutputTokens` it passes to the model. The hold uses it where it
   * is below the registered model's `maxOutputTokens`, never above.
   */
  outputTokens?: number;
};

/**
 * The ceiling one run on this model could charge, for admission: per
 * step, the prompt (`workload.inputTokens`, a 16K budget when unknown)
 * and the output limit (the model's own, or the caller's
 * `workload.outputTokens` where that is lower), times the steps it may
 * take. Refusing on the ceiling is what stops a run that cannot be paid
 * for from burning provider tokens first. An embedding model writes
 * nothing, so only the input is held.
 *
 * @throws {UnknownModelError} when the id has no registered price.
 */
export function estimateWorstCaseCharge(
  modelId: string,
  rate: BillingRate,
  workload: Workload = {}
): Money {
  return applyRate(estimateWorstCaseCost(modelId, workload), rate);
}

/**
 * The ceiling one run on this model could cost the provider, in USD: the
 * same worst case `estimateWorstCaseCharge` bills, before the margin and
 * the deployment's currency. What a deployment-wide spend cap holds.
 *
 * @throws {UnknownModelError} when the id has no registered price.
 */
export function estimateWorstCaseCost(
  modelId: string,
  workload: Workload = {}
): Money {
  const pricing = requireModel(modelId);
  const steps = Math.max(1, Math.floor(workload.steps ?? 1));
  const input = Math.max(
    0,
    Math.ceil(workload.inputTokens ?? ESTIMATE_INPUT_BUDGET)
  );
  const cap = workload.outputTokens;
  const outputBudget =
    modelKind(pricing) === "embedding"
      ? 0
      : cap !== undefined && Number.isFinite(cap)
        ? Math.min(pricing.maxOutputTokens, Math.max(0, Math.ceil(cap)))
        : pricing.maxOutputTokens;
  // A cache write can cost more than plain input; the hold prices the
  // prompt at whichever rate is higher.
  const writeRate = pricing.costPerMCacheWriteInputTokens ?? 0;
  // Stryker disable next-line EqualityOperator: equivalent — at equal rates the prompt is priced the same either way.
  const writesCostMore = writeRate > pricing.costPerMInputTokens;
  return providerCost(
    modelId,
    input * steps,
    outputBudget * steps,
    writesCostMore ? { cacheWriteTokens: input * steps } : {}
  );
}

const ESTIMATE_INPUT_BUDGET = 16_000;
