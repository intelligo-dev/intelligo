import "server-only";

/**
 * The deployment's model.
 *
 * With `GOOGLE_GENERATIVE_AI_API_KEY` set, every turn runs on the partner
 * model in `lib/models.ts` and settles at its registered price. Without it, the stub from
 * `@intelligo-dev/chat/testing` plays the partner: it asks one intake
 * question, then writes a card when asked, so the whole flow — question
 * card, tool call, idea card, canvas, the ideas board — runs in CI and in a
 * fresh clone with no key, settling as the free `stub/echo`.
 *
 * In production the stub is refused unless `INTELLIGO_ALLOW_STUB_MODEL=1`:
 * a deployment that lost its key should fail loudly, not answer with echoes.
 */

import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import {
  createStubLanguageModel,
  type StubPrompt,
} from "@intelligo-dev/chat/testing";

import {
  PARTNER_MODEL_ID,
  PARTNER_PROVIDER_MODEL,
  STUB_MODEL_ID,
} from "@/lib/models";

export const hasProviderKey = () =>
  Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);

/** The id a turn settles with: the real model's, or the free stub's. */
export const CHAT_MODEL_ID = hasProviderKey() ? PARTNER_MODEL_ID : STUB_MODEL_ID;

const CARD_TRIGGER = /\b(card|write it up|validate)\b/i;

const called = (prompt: StubPrompt, tool: string) =>
  JSON.stringify(prompt.filter((m) => m.role !== "system")).includes(tool);

const userTurns = (prompt: StubPrompt) =>
  prompt.filter((message) => message.role === "user").length;

export function getChatModel(modelId: string): LanguageModel {
  void modelId;
  if (hasProviderKey()) return google(PARTNER_PROVIDER_MODEL);
  return createStubLanguageModel({
    modelId: STUB_MODEL_ID,
    reply: async (userText, prompt) => {
      if (called(prompt, "writeIdeaCard")) {
        return "Your idea card is ready — it is on the Ideas board, with its unit economics and a build plan.";
      }
      if (userTurns(prompt) === 1) {
        return "Before I write anything up, one question.";
      }
      return `Noted: "${userText}". Say "write the card" when you want the idea card.`;
    },
    toolCall: (userText, prompt) => {
      if (CARD_TRIGGER.test(userText) && !called(prompt, "writeIdeaCard")) {
        return {
          toolName: "writeIdeaCard",
          input: { brief: userText },
        };
      }
      if (
        userTurns(prompt) === 1 &&
        !called(prompt, "askIntake") &&
        !called(prompt, "writeIdeaCard")
      ) {
        return {
          toolName: "askIntake",
          input: {
            prompt: "Who pays for this today?",
            options: [
              { id: "smb", label: "Small businesses" },
              { id: "consumers", label: "Consumers" },
              { id: "teams", label: "Teams inside companies" },
            ],
            allowFreeform: true,
          },
        };
      }
      return null;
    },
  });
}
