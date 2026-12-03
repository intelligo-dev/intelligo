/**
 * A reader's votes on the messages of their own conversations, and what
 * produced a voted message. Scoped like the rest of the service: every
 * call checks the actor owns the conversation first.
 */

import { and, eq } from "drizzle-orm";

import { db } from "../db";
import { messages, votes } from "../db/schema";
import { ConversationServiceError } from "./errors";
import { getConversation } from "./service";
import type { Conversation, ConversationActor, Vote } from "./types";

/** The most a vote's reason holds; longer text is cut to this. */
export const VOTE_REASON_MAX_LENGTH = 1_000;

/**
 * What produced a message: the conversation's agent, the model the
 * reply ran on (the conversation's, for a message stored before
 * replies kept their own) and its run, when one was recorded.
 */
export type MessageOrigin = {
  agentId: string;
  modelId: string | null;
  executionId: string | null;
};

async function findMessageOrigin(
  conversation: Conversation,
  messageId: string
): Promise<MessageOrigin | null> {
  const [message] = await db
    .select({
      modelId: messages.modelId,
      executionId: messages.executionId,
    })
    .from(messages)
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.conversationId, conversation.id)
      )
    )
    .limit(1);
  if (!message) return null;
  return {
    agentId: conversation.agentId,
    modelId: message.modelId ?? conversation.modelId,
    executionId: message.executionId,
  };
}

/**
 * Vote on a message (upvote or downvote), with what the reader said
 * about it when they were asked. Answers with what produced the
 * message, for whoever reports the vote.
 */
export async function voteMessage(
  actor: ConversationActor,
  params: {
    chatId: string;
    messageId: string;
    type: "up" | "down";
    reason?: string;
  }
): Promise<MessageOrigin> {
  const conversation = await getConversation(actor, params.chatId);
  const origin = await findMessageOrigin(conversation, params.messageId);
  if (!origin) {
    throw new ConversationServiceError("not_found", "Message not found");
  }

  const reason =
    typeof params.reason === "string"
      ? params.reason.trim().slice(0, VOTE_REASON_MAX_LENGTH) || null
      : null;

  await db
    .insert(votes)
    .values({
      chatId: params.chatId,
      messageId: params.messageId,
      isUpvoted: params.type === "up",
      reason,
    })
    .onConflictDoUpdate({
      target: [votes.chatId, votes.messageId],
      // The reason belongs to the vote it came with.
      set: { isUpvoted: params.type === "up", reason },
    });
  return origin;
}

/**
 * Withdraw a vote. A missing vote is not an error, nor is a missing
 * message: the answer then names the conversation's agent and model.
 */
export async function clearVote(
  actor: ConversationActor,
  params: { chatId: string; messageId: string }
): Promise<MessageOrigin> {
  const conversation = await getConversation(actor, params.chatId);
  await db
    .delete(votes)
    .where(
      and(
        eq(votes.chatId, params.chatId),
        eq(votes.messageId, params.messageId)
      )
    );
  return (
    (await findMessageOrigin(conversation, params.messageId)) ?? {
      agentId: conversation.agentId,
      modelId: conversation.modelId,
      executionId: null,
    }
  );
}

/** Get all votes for a conversation. */
export async function getVotes(
  actor: ConversationActor,
  chatId: string
): Promise<Vote[]> {
  await getConversation(actor, chatId);

  return db.select().from(votes).where(eq(votes.chatId, chatId));
}
