/**
 * A reader's verdict on a reply, recorded once and reported once.
 *
 * The registry's `voteMessage` action is two lines over this: the
 * write goes through core's votes table, and the `feedback` hook is
 * the one place telemetry learns about it — the same hook whether the
 * vote came from the page, a panel or a widget.
 */

import {
  VOTE_REASON_MAX_LENGTH,
  clearVote,
  isConversationServiceError,
  voteMessage,
  type MessageOrigin,
} from "@intelligo-dev/core/conversations";

import type { ChatActor, ChatServerConfig } from "./config";

export type ChatFeedback = "up" | "down" | null;

export type RecordChatFeedbackResult =
  { ok: true } | { ok: false; code: "not_found" | "database_error" };

/**
 * Records the vote, then tells `onTurn.feedback` once, with what
 * produced the reply read from the stored message: the conversation's
 * agent, the model the reply ran on and its run. `reason` is what the
 * reader said about the vote, kept with it (cut at 1,000 characters);
 * a cleared vote has none.
 */
export async function recordChatFeedback(
  config: Pick<ChatServerConfig, "onTurn">,
  actor: ChatActor,
  params: {
    conversationId: string;
    messageId: string;
    vote: ChatFeedback;
    reason?: string;
  }
): Promise<RecordChatFeedbackResult> {
  const said =
    params.vote !== null && typeof params.reason === "string"
      ? params.reason.trim().slice(0, VOTE_REASON_MAX_LENGTH)
      : "";
  let origin: MessageOrigin | undefined;
  try {
    if (params.vote === null) {
      origin = await clearVote(actor, {
        chatId: params.conversationId,
        messageId: params.messageId,
      });
    } else {
      origin = await voteMessage(actor, {
        chatId: params.conversationId,
        messageId: params.messageId,
        type: params.vote,
        ...(said ? { reason: said } : {}),
      });
    }
  } catch (error) {
    if (
      isConversationServiceError(error) &&
      (error.code === "not_found" || error.code === "forbidden")
    ) {
      return { ok: false, code: "not_found" };
    }
    return { ok: false, code: "database_error" };
  }

  try {
    await config.onTurn?.feedback?.({
      actor,
      conversationId: params.conversationId,
      messageId: params.messageId,
      vote: params.vote,
      ...(said ? { reason: said } : {}),
      ...(origin?.agentId ? { agentId: origin.agentId } : {}),
      ...(origin?.modelId ? { modelId: origin.modelId } : {}),
      ...(origin?.executionId ? { executionId: origin.executionId } : {}),
    });
  } catch {
    // Telemetry must never fail a vote.
  }
  return { ok: true };
}
