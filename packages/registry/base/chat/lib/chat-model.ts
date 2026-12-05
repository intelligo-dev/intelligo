import "server-only";

/**
 * Consumer-owned model resolution for the chat transport.
 *
 * One key is the whole change between a demo and a real model. With
 * `GOOGLE_GENERATIVE_AI_API_KEY` set (in `.env.local`), every turn runs
 * on Gemini through `@ai-sdk/google`, which the chat item installs.
 * Without it, `getChatModel` returns the framework's deterministic stub
 * (`@intelligo-dev/chat/testing`): it echoes the last user message back
 * through a real token-by-token stream, so a fresh install builds,
 * boots and streams a real `createUIMessageStream` response end to end
 * with no network call.
 *
 * `CHAT_MODEL_ID` is a registered id
 * (`@intelligo-dev/executions/pricing`) either way: the execution
 * boundary bills whatever id the transport settles with, and an id with
 * no registered price is refused at admission. On the stub that means a
 * clean install exercises the real pricing path.
 *
 * Two strings are in play and they are not interchangeable. The
 * registered id (`google/gemini-2.5-flash`) is what a turn is admitted
 * and billed under. The provider's own id is sometimes dated
 * (`claude-sonnet-4-6-20260214`) and lives in the registry entry's
 * `model` field. Read it from there; never derive it by trimming the
 * prefix off the registered id, and never write it out a second time.
 *
 * Another provider is one package and one `case`: `pnpm add
 * @ai-sdk/anthropic`, set its key, and extend `getChatModel` as the
 * comment above it shows.
 */

import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import { createStubLanguageModel } from "@intelligo-dev/chat/testing";
import { getModelPricing } from "@intelligo-dev/executions/pricing";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { routing } from "@/i18n/routing";

/** Must be a registered model id in `@intelligo-dev/executions/pricing`. */
export const CHAT_MODEL_ID = "google/gemini-2.5-flash";

/**
 * The stub replies in the caller's locale. This file lives outside the
 * `[locale]` segment, so the locale comes from the `NEXT_LOCALE` cookie
 * next-intl's middleware sets on every page navigation.
 */
async function resolveLocale(): Promise<string> {
  const cookieName =
    typeof routing.localeCookie === "object"
      ? (routing.localeCookie.name ?? "NEXT_LOCALE")
      : "NEXT_LOCALE";
  const value = (await cookies()).get(cookieName)?.value;
  const locales: readonly string[] = routing.locales;
  return value && locales.includes(value) ? value : routing.defaultLocale;
}

/**
 * Resolves the language model for a chat turn.
 *
 * With a Gemini key, the registered entry's `model` is the string the
 * provider expects. An id registered under a provider this file has no
 * SDK for runs on the default instead. To bind more providers, pick the
 * SDK by the entry's `provider`:
 *
 *   import { anthropic } from "@ai-sdk/anthropic";
 *
 *   const entry = getModelPricing(modelId);
 *   switch (entry?.provider) {
 *     case "anthropic":
 *       return anthropic(entry.model);
 *     case "google":
 *       return google(entry.model);
 *   }
 *
 * One `case` per provider whose package this app installed and whose
 * key is set. Set `CHAT_MODEL_ID` above to the registered id turns run
 * on by default; a model registered with `registerModel` resolves the
 * same way.
 *
 * Without a key, the stub. In a production build the stub refuses to
 * reply, so a deployment that never set a key fails loudly, unless
 * `INTELLIGO_ALLOW_STUB_MODEL=1` says it is meant to run on it.
 */
export function getChatModel(modelId: string): LanguageModel {
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const requested = getModelPricing(modelId);
    const entry =
      requested?.provider === "google"
        ? requested
        : getModelPricing(CHAT_MODEL_ID);
    if (entry) return google(entry.model);
  }
  return createStubLanguageModel({
    modelId: CHAT_MODEL_ID,
    reply: async (userText) => {
      const t = await getTranslations({
        locale: await resolveLocale(),
        namespace: "chat",
      });
      return `${t("stub.preface")}\n\n${t("stub.youSaid")} "${userText}"`;
    },
  });
}
