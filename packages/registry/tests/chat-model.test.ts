/**
 * The chat item's model seam as it ships: a key is the whole change
 * between the stub and a real provider. With
 * `GOOGLE_GENERATIVE_AI_API_KEY` set, a turn runs on the provider's
 * model for the registered id; without it, on the stub, so a fresh
 * install still streams.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ asked: [] as string[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/i18n/routing", () => ({
  routing: { locales: ["en"], defaultLocale: "en", localeCookie: true },
}));
vi.mock("@ai-sdk/google", () => ({
  google: (model: string) => {
    state.asked.push(model);
    return { provider: "google.generative-ai", modelId: model };
  },
}));
vi.mock("@intelligo-dev/chat/testing", () => ({
  createStubLanguageModel: (options: { modelId: string }) => ({
    provider: "intelligo-stub",
    modelId: options.modelId,
  }),
}));
vi.mock("@intelligo-dev/executions/pricing", () => ({
  getModelPricing: (id: string) =>
    ({
      "google/gemini-2.5-flash": {
        provider: "google",
        model: "gemini-2.5-flash",
      },
      "google/gemini-2.5-pro": { provider: "google", model: "gemini-2.5-pro" },
      "anthropic/claude-sonnet-4-6": {
        provider: "anthropic",
        model: "claude-sonnet-4-6-20260214",
      },
    })[id],
}));

const load = () => import("../base/chat/lib/chat-model");

describe("the chat item's model seam", () => {
  beforeEach(() => {
    state.asked.length = 0;
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("runs on the stub while no provider key is set", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    const { getChatModel, CHAT_MODEL_ID } = await load();
    expect(getChatModel(CHAT_MODEL_ID)).toMatchObject({
      provider: "intelligo-stub",
    });
    expect(state.asked).toEqual([]);
  });

  it("runs on the provider's model for the registered id once the key is set", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
    const { getChatModel } = await load();
    expect(getChatModel("google/gemini-2.5-pro")).toMatchObject({
      modelId: "gemini-2.5-pro",
    });
    expect(state.asked).toEqual(["gemini-2.5-pro"]);
  });

  it("falls back to the default model for an id of a provider it has no SDK for", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
    const { getChatModel } = await load();
    getChatModel("anthropic/claude-sonnet-4-6");
    expect(state.asked).toEqual(["gemini-2.5-flash"]);
  });
});
