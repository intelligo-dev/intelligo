import type { ModelPricing } from "@intelligo-dev/executions/pricing";

/**
 * The models this deployment bills against. Every id a turn settles with
 * must be here, or admission refuses it as `unknown_model`.
 *
 * Prices are USD per million tokens, from whoever is called: Anthropic for
 * the eve partner, OpenRouter for the rest. Re-check them before changing
 * the caps in `lib/budget.ts`, which are held against these numbers.
 */

/**
 * The partner's conversation on eve (`agent/agent.ts`), called on
 * Anthropic directly with `ANTHROPIC_API_KEY`.
 */
export const AGENT_MODEL_ID = "claude-haiku-5-5";
/** The larger models a founder can pick for the partner; plans with `pro_models` only. */
export const AGENT_SONNET_ID = "claude-sonnet-5-5";
export const AGENT_OPUS_ID = "claude-opus-5-5";

/** Every model the eve partner may run on, as `agent/agent.ts` checks it. */
export const AGENT_MODEL_IDS = [
  AGENT_MODEL_ID,
  AGENT_SONNET_ID,
  AGENT_OPUS_ID,
] as const;

/**
 * The structured-output calls — the idea-card writer and the search —
 * through OpenRouter; also the whole partner when there is no Anthropic key.
 */
export const PARTNER_MODEL_ID = "anthropic/claude-haiku-5.5";

/** What a turn on the stub model settles as, so CI never books real money. */
export const STUB_MODEL_ID = "stub/echo";

/**
 * OpenRouter's web plugin bills per result returned, on top of tokens
 * ($4 per 1,000 results); a search asks for this many.
 */
export const SEARCH_RESULTS = 3;
export const SEARCH_FEE_MICROS = SEARCH_RESULTS * 4_000;

const NO_CAPABILITIES = {
  thinking: false,
  toolCall: false,
  vision: false,
  webSearch: false,
  codeExec: false,
};

export const MODELS: readonly ModelPricing[] = [
  {
    id: AGENT_MODEL_ID,
    provider: "anthropic",
    model: AGENT_MODEL_ID,
    displayName: "Claude Haiku 5.5",
    // Up to 100K prompt tokens, which a 24-message window stays under.
    costPerMInputTokens: 0.1,
    costPerMOutputTokens: 0.5,
    maxOutputTokens: 2_000,
    capabilities: {
      thinking: false,
      toolCall: true,
      vision: true,
      webSearch: false,
      codeExec: false,
    },
  },
  {
    id: AGENT_SONNET_ID,
    provider: "anthropic",
    model: AGENT_SONNET_ID,
    displayName: "Claude Sonnet 5.5",
    costPerMInputTokens: 2,
    costPerMOutputTokens: 10,
    // Thinks at low effort (`agent/agent.ts`), which bills as output.
    maxOutputTokens: 4_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: false,
      codeExec: false,
    },
  },
  {
    id: AGENT_OPUS_ID,
    provider: "anthropic",
    model: AGENT_OPUS_ID,
    displayName: "Claude Opus 5.5",
    costPerMInputTokens: 4,
    costPerMOutputTokens: 20,
    maxOutputTokens: 4_000,
    capabilities: {
      thinking: true,
      toolCall: true,
      vision: true,
      webSearch: false,
      codeExec: false,
    },
  },
  {
    id: PARTNER_MODEL_ID,
    provider: "openrouter",
    model: PARTNER_MODEL_ID,
    displayName: "Claude Haiku 5.5",
    costPerMInputTokens: 0.1,
    costPerMOutputTokens: 0.5,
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
