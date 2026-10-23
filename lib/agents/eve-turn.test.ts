import type { UIMessageChunk } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyPartnerToken } from "./eve-auth";
import { partnerEveTurn } from "./eve-turn";

const ndjson = (events: unknown[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n");

const CARD_OUTPUT = {
  ideaId: "idea_1",
  version: 1,
  title: "Podcast posts",
  verdict: "pivot",
  score: 38,
  costMicros: 900,
  documentId: "doc_1",
  markdown: "# Podcast posts\n\nBody",
  tokens: { inputTokens: 1200, outputTokens: 800, totalTokens: 2000 },
};

function fakeEve() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/eve/v1/session")) {
      return Response.json({ sessionId: "s_1" });
    }
    return ndjson([
      { type: "step.started", data: { stepIndex: 0, modelId: "claude-haiku-5-5" } },
      {
        type: "actions.requested",
        data: {
          actions: [
            { callId: "c_1", toolName: "writeIdeaCard", input: { brief: "b" } },
          ],
        },
      },
      {
        type: "action.result",
        data: { result: { callId: "c_1", output: CARD_OUTPUT } },
      },
      {
        type: "step.completed",
        data: { stepIndex: 0, usage: { inputTokens: 500, outputTokens: 60 } },
      },
      { type: "turn.completed" },
    ]);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function fakeTurn() {
  return {
    workspaceId: "ws_1",
    userId: "user_1",
    conversationId: "conv_1",
    conversation: null,
    write: vi.fn(),
    addUsage: vi.fn(),
    updateMetadata: vi.fn(async () => {}),
  };
}

async function drain(stream: ReadableStream<UIMessageChunk>) {
  const chunks: UIMessageChunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value);
  }
}

describe("partnerEveTurn", () => {
  const saved = process.env.EVE_SERVICE_SECRET;
  beforeEach(() => {
    process.env.EVE_SERVICE_SECRET = "a".repeat(40);
  });
  afterEach(() => {
    process.env.EVE_SERVICE_SECRET = saved;
  });

  it("signs the turn's caller and model, bills a card's tokens and opens it in the canvas", async () => {
    const { calls, fetchImpl } = fakeEve();
    const turn = fakeTurn();
    const run = partnerEveTurn("http://app.test", fetchImpl);
    const { stream, usage } = await run(
      turn as never,
      { messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }] } as never,
      { modelId: "claude-sonnet-5-5", abortSignal: new AbortController().signal } as never
    );
    const chunks = await drain(stream);

    const auth = new Headers(calls[0]!.init?.headers).get("authorization") ?? "";
    expect(verifyPartnerToken(auth.replace("Bearer ", ""))).toEqual({
      workspaceId: "ws_1",
      userId: "user_1",
      conversationId: "conv_1",
      model: "claude-sonnet-5-5",
    });

    expect(turn.addUsage).toHaveBeenCalledWith(CARD_OUTPUT.tokens, {
      model: "anthropic/claude-haiku-5.5",
    });
    expect(turn.updateMetadata).toHaveBeenCalledWith({ ideaId: "idea_1" });
    const written = turn.write.mock.calls.map(([chunk]) => chunk);
    expect(JSON.stringify(written)).toContain("Podcast posts");

    const output = chunks.find((c) => c.type === "tool-output-available");
    expect(output).toMatchObject({ toolCallId: "c_1", output: { ideaId: "idea_1" } });
    expect(output && "output" in output ? output.output : null).not.toHaveProperty("markdown");
    expect(output && "output" in output ? output.output : null).not.toHaveProperty("tokens");

    // Settles on the model it was admitted on, not the id eve reports.
    await expect(usage).resolves.toMatchObject({
      inputTokens: 500,
      outputTokens: 60,
      modelId: "claude-sonnet-5-5",
    });
  });

  it("answers each turn with its own reply, past the session.waiting that ends the last one", async () => {
    // eve's log for two turns, as it streams it: each turn ends with
    // turn.completed and then session.waiting.
    const turnEvents = (n: number, text: string) => [
      { type: "turn.started", data: { turnId: `turn_${n}` }, meta: { id: `ts${n}` } },
      { type: "step.started", data: { stepIndex: 0 }, meta: { id: `ss${n}` } },
      { type: "message.appended", data: { stepIndex: 0, messageDelta: text }, meta: { id: `ma${n}` } },
      { type: "message.completed", data: { stepIndex: 0 }, meta: { id: `mc${n}` } },
      { type: "step.completed", data: { stepIndex: 0, usage: { inputTokens: 10, outputTokens: 5 } }, meta: { id: `sc${n}` } },
      { type: "turn.completed", meta: { id: `tc${n}` } },
      { type: "session.waiting", meta: { id: `sw${n}` } },
    ];
    const log = [
      { type: "session.started", meta: { id: "s0" } },
      ...turnEvents(0, "first reply"),
      ...turnEvents(1, "second reply"),
    ];
    const fetchImpl = (async (url: string | URL) => {
      const href = String(url);
      if (href.includes("/stream?")) {
        const from = Number(new URL(href).searchParams.get("startIndex"));
        return ndjson(log.slice(from));
      }
      return Response.json({ sessionId: "s_1" });
    }) as typeof fetch;

    const run = partnerEveTurn("http://app.test", fetchImpl);
    const metadata: Record<string, unknown> = {};
    const turnWith = () => ({
      ...fakeTurn(),
      conversation: { metadata: { ...metadata } },
      updateMetadata: vi.fn(async (patch: Record<string, unknown>) => {
        Object.assign(metadata, patch);
      }),
    });
    const say = async (text: string) => {
      const { stream } = await run(
        turnWith() as never,
        { messages: [{ id: text, role: "user", parts: [{ type: "text", text }] }] } as never,
        { modelId: "claude-haiku-5-5", abortSignal: new AbortController().signal } as never
      );
      return (await drain(stream))
        .map((c) => (c.type === "text-delta" ? c.delta : ""))
        .join("");
    };

    expect(await say("one")).toBe("first reply");
    expect(await say("two")).toBe("second reply");
  });
});
