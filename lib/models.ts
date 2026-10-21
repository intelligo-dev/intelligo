import type { ModelPricing } from "@intelligo-dev/executions/pricing";

/**
 * The models this deployment bills against. Every id a turn settles with
 * must be here, or admission refuses it as `unknown_model`.
 *
 * Prices are Google's published paid-tier rates (USD per million tokens)
 * for Gemini 2.5 Flash-Lite; re-check them before changing the budget in
 * `lib/budget.ts`, which is computed from these numbers.
 */

/** The partner agent, the idea-card writer and the search call. */
export const PARTNER_MODEL_ID = "google/gemini-2.5-flash-lite";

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
    model: "gemini-2.5-flash-lite",
    displayName: "Gemini 2.5 Flash-Lite",
    costPerMInputTokens: 0.1,
    costPerMOutputTokens: 0.4,
    maxOutputTokens: 2_000,
    capabilities: {
      thinking: false,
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
