"use server";

/**
 * The read of a shared conversation by its link. With `public` sharing
 * the reader is anyone holding it; with `workspace` sharing the reader
 * must be signed in as a member of the conversation's workspace; with
 * sharing off no link opens (`setConversationSharing`, bound from the
 * composition root, decides in `getPublicConversation`). What they get
 * is decided by `sanitizeForShare` (`@intelligo-dev/chat`) — the
 * transcript minus reasoning, tool details, provider metadata,
 * transient parts and file URLs. A product that wants a named tool's
 * output on the page passes a policy here.
 */

import { getAuthSession } from "@intelligo-dev/auth";
import { sanitizeForShare, toUIMessages } from "@intelligo-dev/chat";
import type { UIMessage } from "ai";
import {
  getPublicConversation,
  getPublicMessages,
  isConversationServiceError,
} from "@intelligo-dev/core/conversations";

export type SharedConversation = {
  /** The share link's token: the conversation's own id stays private. */
  id: string;
  title: string | null;
  updatedAt: string;
  messages: UIMessage[];
};

/** The most messages a share page reads and renders. */
const SHARED_MESSAGE_LIMIT = 200;

export async function loadSharedConversation(
  id: string
): Promise<SharedConversation | null> {
  try {
    // Who is reading, when anyone is signed in: what `workspace` sharing checks.
    const reader = { readerUserId: (await getAuthSession())?.user.id ?? null };
    const conversation = await getPublicConversation(id, reader);
    // The link is resolved once, and the page shows the latest part of
    // a long conversation: this is the one page served to strangers.
    const rows = await getPublicMessages(id, {
      ...reader,
      conversation,
      limit: SHARED_MESSAGE_LIMIT,
    });
    return {
      id,
      title: conversation.title,
      updatedAt: conversation.updatedAt.toISOString(),
      messages: sanitizeForShare(toUIMessages(rows)),
    };
  } catch (error) {
    if (isConversationServiceError(error) && error.code === "not_found") {
      return null;
    }
    throw error;
  }
}
