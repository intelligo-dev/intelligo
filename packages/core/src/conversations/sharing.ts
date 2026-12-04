/**
 * Sharing a conversation: the owner publishes it, and anyone holding its
 * link reads it without an account.
 */

import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import { conversations, member, messages, users } from "../db/schema";
import { createLogger } from "../logger";
import { createRegistryRef } from "../registry";
import { ConversationServiceError } from "./errors";
import { getConversation } from "./service";
import type { Conversation, ConversationActor, Message } from "./types";

const log = createLogger("conversations");

export type ConversationVisibility = "private" | "public";

/**
 * Who a share link opens for: anyone holding it (`public`, the default),
 * only signed-in members of the conversation's workspace (`workspace`),
 * or nobody, with sharing turned off (`off`). A product whose
 * conversations must not leave its tenants binds it once from the
 * composition root.
 */
export type ConversationSharing = "public" | "workspace" | "off";

// In the shared registry, not a module-scope `let`: a bundler that
// loads this module twice would leave the copy a share page reads at
// `public` whatever the composition root set in the other.
const sharing = createRegistryRef<ConversationSharing>(
  "core/conversation-sharing",
  "public"
);

/** Sets who share links open for; bound once from the composition root. */
export function setConversationSharing(mode: ConversationSharing): void {
  sharing.set(mode);
}

/** Who share links open for (`setConversationSharing`). */
export function conversationSharing(): ConversationSharing {
  return sharing.get();
}

/** Who share links open for in one workspace. */
export type ConversationSharingResolver = (
  workspaceId: string
) => ConversationSharing | Promise<ConversationSharing>;

const resolver = createRegistryRef<ConversationSharingResolver | null>(
  "core/conversation-sharing-resolver",
  null
);

/**
 * Lets each workspace have its own answer: a product whose customers
 * decide whether their conversations may leave the workspace binds a
 * resolver that reads their setting. Without one, or with `null`, every
 * workspace follows `setConversationSharing`.
 */
export function setConversationSharingResolver(
  resolve: ConversationSharingResolver | null
): void {
  resolver.set(resolve);
}

/**
 * Who share links open for in this workspace: the resolver's answer
 * when one is bound, the deployment's otherwise. A resolver that throws
 * is answered as `off`: a setting that cannot be read closes a link, it
 * does not open one.
 */
export async function conversationSharingFor(
  workspaceId: string
): Promise<ConversationSharing> {
  const resolve = resolver.get();
  if (!resolve) return sharing.get();
  try {
    return await resolve(workspaceId);
  } catch (error) {
    log.error("The conversation sharing resolver failed; sharing is off", {
      workspaceId,
      error,
    });
    return "off";
  }
}

/**
 * Publish or unpublish a conversation. Public means readable by whoever
 * `conversationSharing()` lets hold its share link (`shareRef`). With
 * sharing off, publishing is refused (`sharing_off`); unpublishing
 * always works.
 */
export async function setConversationVisibility(
  actor: ConversationActor,
  id: string,
  visibility: ConversationVisibility
): Promise<Conversation> {
  await getConversation(actor, id);
  if (
    visibility === "public" &&
    (await conversationSharingFor(actor.workspaceId)) === "off"
  ) {
    throw new ConversationServiceError(
      "sharing_off",
      "Conversation sharing is turned off"
    );
  }

  // Sharing an already public conversation keeps its link; sharing it
  // again after unsharing issues a new one, and unsharing forgets it.
  const shareToken =
    visibility === "public"
      ? sql`CASE WHEN ${conversations.visibility} = 'public' AND ${conversations.shareToken} IS NOT NULL THEN ${conversations.shareToken} ELSE ${newShareToken()} END`
      : null;

  const [updated] = await db
    .update(conversations)
    .set({ visibility, shareToken, updatedAt: new Date() })
    .where(eq(conversations.id, id))
    .returning();

  if (!updated) {
    throw new ConversationServiceError(
      "database_error",
      "Failed to update conversation visibility"
    );
  }

  return updated;
}

/** 18 random bytes, base64url: the part of a share link nobody can guess. */
function newShareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/**
 * The public link's path segment for a conversation: its share token,
 * or its id when it was shared before conversations had tokens.
 */
export function shareRef(row: {
  id: string;
  shareToken: string | null;
}): string {
  return row.shareToken ?? row.id;
}

/**
 * A conversation its owner published, by its share link alone — no
 * actor, because the reader has none. `ref` is the share token; a
 * conversation shared before tokens existed, and not re-shared since,
 * still answers to its id. Everything else about the row stays
 * private: only what a shared page shows is projected.
 *
 * The link answers only while its author is a member of the
 * conversation's workspace and their account is not deleted: once they
 * leave, are removed, or delete their account, nobody is left who could
 * unshare it, so it stops being public by itself.
 *
 * With sharing off no link answers; with `workspace` sharing only a
 * `readerUserId` that is a member of the conversation's workspace gets
 * it. Anything else is `not_found`, as a link that names nothing.
 */
export async function getPublicConversation(
  ref: string,
  options: { readerUserId?: string | null } = {}
): Promise<{
  id: string;
  title: string | null;
  agentId: string;
  createdAt: Date;
  updatedAt: Date;
}> {
  // Off for the whole deployment, with no workspace to say otherwise:
  // nothing to look up.
  if (!resolver.get() && sharing.get() === "off") {
    throw new ConversationServiceError("not_found", "Conversation not found");
  }
  const [row] = await db
    .select({
      id: conversations.id,
      workspaceId: conversations.workspaceId,
      title: conversations.title,
      agentId: conversations.agentId,
      createdAt: conversations.createdAt,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .innerJoin(
      users,
      and(eq(users.id, conversations.userId), isNull(users.deletedAt))
    )
    .innerJoin(
      member,
      and(
        eq(member.userId, conversations.userId),
        eq(member.organizationId, conversations.workspaceId)
      )
    )
    .where(
      and(
        eq(conversations.visibility, "public"),
        or(
          eq(conversations.shareToken, ref),
          and(isNull(conversations.shareToken), eq(conversations.id, ref))
        )
      )
    )
    .limit(1);

  if (!row) {
    throw new ConversationServiceError("not_found", "Conversation not found");
  }
  const mode = await conversationSharingFor(row.workspaceId);
  if (mode === "off") {
    throw new ConversationServiceError("not_found", "Conversation not found");
  }
  if (mode === "workspace") {
    const reader = options.readerUserId;
    const [isMember] = reader
      ? await db
          .select({ id: member.id })
          .from(member)
          .where(
            and(
              eq(member.userId, reader),
              eq(member.organizationId, row.workspaceId)
            )
          )
          .limit(1)
      : [];
    if (!isMember) {
      throw new ConversationServiceError("not_found", "Conversation not found");
    }
  }
  const { workspaceId: _workspaceId, ...shown } = row;
  return shown;
}

/** A conversation a workspace has shared, for whoever manages its links. */
export interface SharedConversation {
  id: string;
  title: string | null;
  updatedAt: Date;
  sharedBy: { id: string; name: string | null; email: string | null };
}

/**
 * Every conversation of a workspace that is shared, newest first, with
 * its author. For a workspace's owner, who answers for what leaves it;
 * the caller authorizes. The share link is not returned: this is for
 * taking links back, not for opening them.
 */
export async function listSharedConversations(
  workspaceId: string,
  options: { limit?: number } = {}
): Promise<SharedConversation[]> {
  const rows = await db
    .select({
      id: conversations.id,
      title: conversations.title,
      updatedAt: conversations.updatedAt,
      userId: conversations.userId,
      name: users.name,
      email: users.email,
    })
    .from(conversations)
    .leftJoin(users, eq(users.id, conversations.userId))
    .where(
      and(
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.visibility, "public")
      )
    )
    .orderBy(desc(conversations.updatedAt))
    .limit(Math.min(Math.max(1, Math.floor(options.limit ?? 200)), 500));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    updatedAt: row.updatedAt,
    sharedBy: { id: row.userId, name: row.name, email: row.email },
  }));
}

/**
 * Takes a workspace's share link back, whoever in it shared the
 * conversation. False when the id is not a shared conversation of this
 * workspace; the caller authorizes.
 */
export async function unshareConversation(
  workspaceId: string,
  id: string
): Promise<boolean> {
  const updated = await db
    .update(conversations)
    .set({ visibility: "private", shareToken: null, updatedAt: new Date() })
    .where(
      and(
        eq(conversations.id, id),
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.visibility, "public")
      )
    )
    .returning({ id: conversations.id });
  return updated.length > 0;
}

/**
 * The messages of a published conversation, by its share link, oldest
 * first. Throws `not_found` when the link names nothing the reader may
 * open (`getPublicConversation`).
 */
export async function getPublicMessages(
  ref: string,
  options: {
    readerUserId?: string | null;
    /**
     * What `getPublicConversation` returned for this link and reader, so
     * a caller that has it does not resolve the link a second time.
     * Only ever that value: an id from anywhere else skips the check
     * that the conversation is published.
     */
    conversation?: { id: string };
    /** The most recent messages only, still oldest first. Default: all. */
    limit?: number;
  } = {}
): Promise<Message[]> {
  const { id } =
    options.conversation ?? (await getPublicConversation(ref, options));
  if (options.limit === undefined) {
    return db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.createdAt));
  }
  const latest = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(desc(messages.createdAt))
    .limit(Math.max(1, Math.floor(options.limit)));
  return latest.reverse();
}
