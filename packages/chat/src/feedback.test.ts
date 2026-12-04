import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  voteMessage: vi.fn(),
  clearVote: vi.fn(),
}));

class FakeError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

vi.mock("@intelligo-dev/core/conversations", () => ({
  VOTE_REASON_MAX_LENGTH: 1_000,
  voteMessage: mocks.voteMessage,
  clearVote: mocks.clearVote,
  isConversationServiceError: (e: unknown) => e instanceof FakeError,
}));

import { recordChatFeedback } from "./feedback";

const actor = { workspaceId: "ws-1", userId: "u-1" };
const params = { conversationId: "c-1", messageId: "m-1" };

afterEach(() => vi.clearAllMocks());

describe("recordChatFeedback", () => {
  it("writes a vote and tells the feedback hook once", async () => {
    const feedback = vi.fn();
    const result = await recordChatFeedback({ onTurn: { feedback } }, actor, {
      ...params,
      vote: "up",
    });
    expect(result).toEqual({ ok: true });
    expect(mocks.voteMessage).toHaveBeenCalledWith(actor, {
      chatId: "c-1",
      messageId: "m-1",
      type: "up",
    });
    expect(feedback).toHaveBeenCalledWith({ actor, ...params, vote: "up" });
  });

  it("tells the hook what produced the reply, and what the reader said", async () => {
    mocks.voteMessage.mockResolvedValueOnce({
      agentId: "support",
      modelId: "acme/large-1",
      executionId: "exec-1",
    });
    const feedback = vi.fn();
    await recordChatFeedback({ onTurn: { feedback } }, actor, {
      ...params,
      vote: "down",
      reason: "  wrong figure  ",
    });
    expect(mocks.voteMessage).toHaveBeenCalledWith(actor, {
      chatId: "c-1",
      messageId: "m-1",
      type: "down",
      reason: "wrong figure",
    });
    expect(feedback).toHaveBeenCalledWith({
      actor,
      ...params,
      vote: "down",
      reason: "wrong figure",
      agentId: "support",
      modelId: "acme/large-1",
      executionId: "exec-1",
    });
  });

  it("leaves out what is not known, and a reason on a cleared vote", async () => {
    mocks.clearVote.mockResolvedValueOnce({
      agentId: "support",
      modelId: null,
      executionId: null,
    });
    const feedback = vi.fn();
    await recordChatFeedback({ onTurn: { feedback } }, actor, {
      ...params,
      vote: null,
      reason: "ignored",
    });
    expect(feedback).toHaveBeenCalledWith({
      actor,
      ...params,
      vote: null,
      agentId: "support",
    });
  });

  it("clears a vote for null", async () => {
    await recordChatFeedback({}, actor, { ...params, vote: null });
    expect(mocks.clearVote).toHaveBeenCalledWith(actor, {
      chatId: "c-1",
      messageId: "m-1",
    });
  });

  it("maps a missing or foreign message to not_found and never throws from the hook", async () => {
    mocks.voteMessage.mockRejectedValueOnce(new FakeError("forbidden"));
    expect(
      await recordChatFeedback({}, actor, { ...params, vote: "down" })
    ).toEqual({ ok: false, code: "not_found" });

    mocks.voteMessage.mockResolvedValueOnce(undefined);
    const feedback = vi.fn().mockRejectedValue(new Error("telemetry down"));
    expect(
      await recordChatFeedback({ onTurn: { feedback } }, actor, {
        ...params,
        vote: "down",
      })
    ).toEqual({ ok: true });
  });
});
