import "server-only";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

import { PARTNER_MODEL_ID } from "@/lib/models";

/**
 * The structured-output calls (card writer, search) go through OpenRouter;
 * so does the whole partner when there is no Anthropic key.
 */
export const hasProviderKey = () => Boolean(process.env.OPENROUTER_API_KEY);

/** With it, the partner's conversation runs on eve, on Anthropic directly. */
export const hasAnthropicKey = () => Boolean(process.env.ANTHROPIC_API_KEY);

let provider: ReturnType<typeof createOpenAICompatible> | undefined;

function openrouter() {
  provider ??= createOpenAICompatible({
    name: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY,
    includeUsage: true,
    // The idea card and the search answer are JSON-schema output; without
    // this the schema is dropped and the model writes markdown.
    supportsStructuredOutputs: true,
    headers: {
      "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost",
      "X-Title": "Idea Partner",
    },
  });
  return provider;
}

/** The partner model, as the AI SDK calls it. */
export function partnerModel(): LanguageModel {
  return openrouter().chatModel(PARTNER_MODEL_ID);
}
