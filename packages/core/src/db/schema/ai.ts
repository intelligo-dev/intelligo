/**
 * Chat persistence every product shares: conversations, messages,
 * attachments, votes and documents (artifact versions).
 */

import {
  pgTable,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
  boolean,
  primaryKey,
  jsonb,
} from "drizzle-orm/pg-core";
import { organization, users } from "./auth";

/**
 * A product that attaches typed state to a conversation puts it under
 * `productContext` and owns the shape.
 */
export type ConversationMetadata = {
  conversationSummary?: string; // LLM-generated summary of pruned messages
  productContext?: Record<string, unknown>;
  [key: string]: unknown;
};

/** One chat session between a user and an agent, within a workspace. */
export const conversations = pgTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(), // the product's agent slug
    title: text("title"), // Nullable until the product sets one
    modelId: text("model_id"), // e.g., "openai/gpt-4o"
    visibility: text("visibility").notNull().default("private"), // "private" | "public"
    /**
     * The unguessable part of a public link, issued fresh each time the
     * conversation is shared, so unsharing and sharing again retires
     * every link handed out before.
     */
    shareToken: text("share_token"),
    metadata: jsonb("metadata"), // ConversationMetadata
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("conversations_workspace_id_idx").on(table.workspaceId),
    index("conversations_user_id_idx").on(table.userId),
    index("conversations_workspace_updated_idx").on(
      table.workspaceId,
      table.updatedAt
    ),
    index("conversations_workspace_user_idx").on(
      table.workspaceId,
      table.userId
    ),
    // A reader's own list, newest change first: the history sidebar.
    index("conversations_workspace_user_updated_idx").on(
      table.workspaceId,
      table.userId,
      table.updatedAt.desc()
    ),
    uniqueIndex("conversations_share_token_idx").on(table.shareToken),
  ]
);

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // "user" | "assistant" | "system" | "tool"
    content: text("content"), // Nullable; `parts` holds the message
    parts: text("parts").notNull(), // JSON array of AI SDK UIMessagePart objects
    attachments: text("attachments"), // JSON array of file attachment metadata
    toolInvocations: text("tool_invocations"), // JSON string of tool calls/results (AI SDK format)
    tokenCount: integer("token_count"),
    /**
     * The run that wrote a reply and the model it ran on, so a vote or
     * a report on the message can be traced to what produced it. No
     * foreign key: the executions table belongs to another package,
     * and a run's row may be pruned before its message is.
     */
    executionId: text("execution_id"),
    modelId: text("model_id"),
    /**
     * Why a reply ended before the model finished it (`hold_refused`,
     * `aborted`), and for a refused hold the port's code. Null for a
     * reply that finished, and on every row written before the columns
     * existed.
     */
    stopReason: text("stop_reason"),
    stopCode: text("stop_code"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("messages_conversation_id_idx").on(table.conversationId),
    index("messages_conversation_created_idx").on(
      table.conversationId,
      table.createdAt
    ),
  ]
);

/**
 * Files a user put into a conversation. The object lives behind the
 * storage port under `storage_key`; the
 * row is what makes a URL safe to hand out (tenancy, type, size).
 * `conversation_id` is set once the turn that carried the file is
 * persisted; a row that never gets one is an orphan to sweep.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    extractedText: text("extracted_text"), // document text for the model, when a policy extracts it
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("attachments_workspace_id_idx").on(table.workspaceId),
    index("attachments_conversation_id_idx").on(table.conversationId),
    index("attachments_user_id_idx").on(table.userId),
    uniqueIndex("attachments_storage_key_idx").on(table.storageKey),
  ]
);

/**
 * Storage objects whose attachment row is gone and which the maintenance
 * sweep has yet to delete. The database queues a key whenever an
 * attachment row is deleted, by any path — a sweep, or a workspace or
 * user deletion cascading — so no object outlives its row unnoticed.
 */
export const storageDeletions = pgTable("storage_deletions", {
  storageKey: text("storage_key").primaryKey(),
  queuedAt: timestamp("queued_at").notNull().defaultNow(),
});

/** One vote per message (composite key on chat and message). */
export const votes = pgTable(
  "votes",
  {
    chatId: text("chat_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    isUpvoted: boolean("is_upvoted").notNull(),
    /** What the reader said about the vote, when asked; at most 1,000 characters. */
    reason: text("reason"),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.messageId] }),
    index("votes_message_id_idx").on(table.messageId),
  ]
);

/**
 * AI-generated documents with version history: each save is a new row,
 * keyed on id + createdAt.
 */
export const documents = pgTable(
  "documents",
  {
    id: text("id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    title: text("title").notNull(),
    content: text("content"),
    kind: text("kind").notNull().default("text"),
    metadata: jsonb("metadata"), // Structured data (e.g. a report's JSON)
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.id, table.createdAt] }),
    index("documents_workspace_id_idx").on(table.workspaceId),
    index("documents_user_id_idx").on(table.userId),
  ]
);

export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = typeof conversations.$inferInsert;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = typeof messages.$inferInsert;
export type Attachment = typeof attachments.$inferSelect;
export type InsertAttachment = typeof attachments.$inferInsert;
export type Vote = typeof votes.$inferSelect;
export type InsertVote = typeof votes.$inferInsert;
export type Document = typeof documents.$inferSelect;
export type InsertDocument = typeof documents.$inferInsert;
