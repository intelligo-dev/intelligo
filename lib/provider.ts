import "server-only";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

import { PARTNER_MODEL_ID } from "@/lib/models";

/** Every model call goes through OpenRouter: one key, one bill. */
export const hasProviderKey = () => Boolean(process.env.OPENROUTER_API_KEY);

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
