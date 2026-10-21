import type { ModelPricing } from "@intelligo-dev/executions/pricing";

/**
 * The models this deployment bills against. Every id a turn settles with
 * must be here, or admission refuses it as `unknown_model`.
 *
 * Prices are Google's published standard paid-tier rates (USD per million
 * tokens, thinking tokens billed as output); re-check them before changing
 * the caps in `lib/budget.ts`, which are held against these numbers.
 */

/** The partner agent, the idea-card writer and the search call. */
export const PARTNER_MODEL_ID = "google/gemini-3.5-flash-lite";

/** The id Google's SDK expects for it. */
export const PARTNER_PROVIDER_MODEL = "gemini-3.5-flash-lite";

/** What a turn on the stub model settles as, so CI never books real money. */
export const STUB_MODEL_ID = "stub/echo";

const NO_CAPABILITIES = {
  thinking: false,
  toolCall: false,
  vision: false,
  webSearch: false,
  codeExec: false,
};

export const MODELS: readonly ModelPricing[] = [
  {
    id: PARTNER_MODEL_ID,
    provider: "google",
    model: PARTNER_PROVIDER_MODEL,
    displayName: "Gemini 3.5 Flash-Lite",
    costPerMInputTokens: 0.3,
    costPerMOutputTokens: 2.5,
    maxOutputTokens: 2_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: true,
      codeExec: false,
    },
  },
  {
    id: STUB_MODEL_ID,
    provider: "stub",
    model: "echo",
    displayName: "Stub (no provider)",
    costPerMInputTokens: 0,
    costPerMOutputTokens: 0,
    maxOutputTokens: 2_000,
    capabilities: { ...NO_CAPABILITIES, toolCall: true },
  },
];
