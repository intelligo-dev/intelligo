"use server";

/**
 * Chat conversation actions — thin transport over
 * `@intelligo-dev/core/conversations`: resolve the caller's actor
 * via `requireWorkspace()`, call the core service, map any
 * `ConversationServiceError` to a friendly message, and reshape the
 * result for the page and its client components. Sending a message and
 * streaming a reply is NOT here — that is `app/api/chat/route.ts`,
 * because streaming needs a Route Handler, not a Server Action.
 *
 * `loadConversationForChat` is the one read that treats `not_found` as
 * success rather than failure: `app/[locale]/(app)/chat/page.tsx`
 * redirects to `/chat/<uuid>` without creating a row (see its doc
 * comment), so the very first render of a brand-new conversation
 * legitimately has no `conversations` row yet — the route handler
 * creates it on the first POST. Every other action here treats
 * `not_found`/`forbidden` as a genuine failure.
 */

import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";
import { revalidatePath } from "next/cache";

import {
  emitSecurityEvent,
  isAuthGuardError,
  requireWorkspace,
} from "@intelligo-dev/auth";
import { recordChatFeedback, toUIMessages } from "@intelligo-dev/chat";
import {
  getDocumentVersions,
  isDocumentServiceError,
  saveDocument,
} from "@intelligo-dev/core/documents";
import {
  conversationSharingFor,
  type ConversationSharing,
  deleteConversation as deleteConversationRow,
  getConversation,
  getMessage,
  getRecentMessages,
  getVotes,
  isConversationServiceError,
  listConversations,
  renameConversation as renameConversationRow,
  setConversationVisibility,
  shareRef,
  updateConversationMetadata,
} from "@intelligo-dev/core/conversations";
import type { ActionResult } from "@intelligo-dev/next";

import { chatServerConfig } from "@/lib/chat-server-config";

export type ChatActionResult<T> = ActionResult<T>;

type Translator = Awaited<ReturnType<typeof getTranslations>>;

const log = createLogger("chat-actions");

function friendlyMessageKey(code: string): string | undefined {
  switch (code) {
    case "not_found":
      return "actions.conversationNotFound";
    case "forbidden":
      return "actions.conversationForbidden";
    case "invalid_input":
      return "actions.invalidTitle";
    case "sharing_off":
      return "actions.sharingOff";
    case "database_error":
      return "actions.databaseError";
    default:
      return undefined;
  }
}

function friendlyError(t: Translator, error: unknown): string {
  // Unknown errors deliberately map to the generic key — a raw
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  // A document refused for its input (too long, an unknown kind, a
  // conversation not the reader's) is not a conversation's bad title.
  if (isDocumentServiceError(error) && error.code === "invalid_input") {
    return t("actions.invalidArtifact");
  }
  if (isConversationServiceError(error) || isDocumentServiceError(error)) {
    const key = friendlyMessageKey(error.code);
    return key ? t(key) : t("actions.genericError");
  }
  // Not one of the services' own refusals, nor the guard's: a bug, or
  // something down.
  if (!isAuthGuardError(error)) {
    log.error("A chat action failed", { error });
  }
  return t("actions.genericError");
}

async function actor() {
  const { workspace, user } = await requireWorkspace();
  return { workspaceId: workspace.id, userId: user.id };
}

export type ConversationSummary = {
  id: string;
  title: string | null;
  updatedAt: string;
  pinned: boolean;
};

/** Recent conversations for the sidebar, most recently updated first. */
export async function listConversationHistory(): Promise<
  ChatActionResult<ConversationSummary[]>
> {
  try {
    // Enough to fill a sidebar and be worth searching. The cap is
    // deliberate: past a few hundred, filtering belongs in a query,
    // not in the browser (see `components/chat/chat-history-nav.tsx`).
    const rows = await listConversations(await actor(), { limit: 100 });
    return {
      success: true,
      data: rows.map((row) => ({
        id: row.id,
        title: row.title,
        updatedAt: row.updatedAt.toISOString(),
        pinned: (row.metadata as { pinned?: unknown } | null)?.pinned === true,
      })),
    };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/** How many messages a conversation opens with, and each earlier page adds. */
const HISTORY_PAGE = 100;

export type LoadedConversation = {
  conversation: { id: string; title: string | null } | null;
  /** The latest page of the transcript, oldest first. */
  messages: ReturnType<typeof toUIMessages>;
  /** Whether messages precede the page (`loadEarlierMessages`). */
  hasEarlier: boolean;
  /** The reader's votes, by message id. */
  votes: Record<string, "up" | "down">;
};

/**
 * Loads a conversation and its latest messages for the thread's
 * initial state. A conversation id with no row yet resolves as a brand-new,
 * empty chat rather than an error — see the module doc comment above.
 */
export async function loadConversationForChat(
  id: string
): Promise<ChatActionResult<LoadedConversation>> {
  try {
    const scoped = await actor();

    try {
      const conversation = await getConversation(scoped, id);
      const [page, voteRows] = await Promise.all([
        getRecentMessages(scoped, id, { limit: HISTORY_PAGE }),
        getVotes(scoped, id),
      ]);
      const votes: Record<string, "up" | "down"> = {};
      for (const vote of voteRows) {
        votes[vote.messageId] = vote.isUpvoted ? "up" : "down";
      }
      return {
        success: true,
        data: {
          conversation: { id: conversation.id, title: conversation.title },
          // Stored parts are a JSON string; a corrupt row costs one
          // message, not the conversation.
          messages: toUIMessages(page.messages),
          hasEarlier: page.hasEarlier,
          votes,
        },
      };
    } catch (error) {
      if (isConversationServiceError(error) && error.code === "not_found") {
        return {
          success: true,
          data: {
            conversation: null,
            messages: [],
            hasEarlier: false,
            votes: {},
          },
        };
      }
      throw error;
    }
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/** The page of messages before `before`, for a thread scrolled to its top. */
export async function loadEarlierMessages(
  id: string,
  before: string
): Promise<
  ChatActionResult<{
    messages: ReturnType<typeof toUIMessages>;
    hasEarlier: boolean;
  }>
> {
  try {
    const page = await getRecentMessages(await actor(), id, {
      limit: HISTORY_PAGE,
      before,
    });
    return {
      success: true,
      data: {
        messages: toUIMessages(page.messages),
        hasEarlier: page.hasEarlier,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

export async function renameConversation(
  id: string,
  title: string
): Promise<ChatActionResult<{ title: string | null }>> {
  try {
    const updated = await renameConversationRow(await actor(), id, title);
    return { success: true, data: { title: updated.title } };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

export async function deleteConversation(
  id: string
): Promise<ChatActionResult<undefined>> {
  try {
    await deleteConversationRow(await actor(), id);
    return { success: true, data: undefined };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/** Pin a conversation to the top of the sidebar, or unpin it. */
export async function setConversationPinned(
  id: string,
  pinned: boolean
): Promise<ChatActionResult<undefined>> {
  // The value is stored in the conversation's metadata as sent.
  if (typeof pinned !== "boolean") {
    return {
      success: false,
      error: (await getTranslations("chat"))("actions.genericError"),
    };
  }
  try {
    await updateConversationMetadata(await actor(), id, { pinned });
    return { success: true, data: undefined };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/**
 * The reader's verdict on a reply; `null` withdraws it. `reason` is what
 * they said about it, for a page that asks: kept with the vote and
 * handed to `onTurn.feedback`, cut at 1,000 characters.
 */
export async function voteMessage(
  conversationId: string,
  messageId: string,
  vote: "up" | "down" | null,
  reason?: string
): Promise<ChatActionResult<undefined>> {
  const t = await getTranslations("chat");
  if (vote !== "up" && vote !== "down" && vote !== null) {
    return { success: false, error: t("actions.feedbackFailed") };
  }
  try {
    const result = await recordChatFeedback(chatServerConfig, await actor(), {
      conversationId,
      messageId,
      vote,
      // A server action's argument is whatever the client sent.
      ...(typeof reason === "string" ? { reason } : {}),
    });
    if (!result.ok) {
      return {
        success: false,
        error: t(
          result.code === "not_found"
            ? "actions.conversationNotFound"
            : "actions.feedbackFailed"
        ),
      };
    }
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(t, error) };
  }
}

/**
 * Whether the conversation is published, the path segment of its
 * public link (`/share/<ref>`), and who such a link opens for
 * in the caller's workspace (`conversationSharingFor`, the deployment's
 * mode or the product's resolver, bound from the composition root): `off`
 * means the dialog offers nothing.
 */
export async function getShareState(id: string): Promise<
  ChatActionResult<{
    shared: boolean;
    ref: string | null;
    sharing: ConversationSharing;
  }>
> {
  try {
    const caller = await actor();
    const row = await getConversation(caller, id);
    const sharing = await conversationSharingFor(caller.workspaceId);
    const shared = row.visibility === "public" && sharing !== "off";
    return {
      success: true,
      data: { shared, ref: shared ? shareRef(row) : null, sharing },
    };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

export async function setConversationShared(
  id: string,
  shared: boolean
): Promise<ChatActionResult<{ shared: boolean; ref: string | null }>> {
  if (typeof shared !== "boolean") {
    return {
      success: false,
      error: (await getTranslations("chat"))("actions.genericError"),
    };
  }
  try {
    const { workspace, user, session } = await requireWorkspace();
    const owner = { workspaceId: workspace.id, userId: user.id };
    const before = await getConversation(owner, id);
    const row = await setConversationVisibility(
      owner,
      id,
      shared ? "public" : "private"
    );
    revalidatePath(`/share/${shareRef(before)}`);
    const published = row.visibility === "public";
    // A public link outlives the session that made it: the workspace's
    // trail says who published or withdrew it, and for whom they acted.
    if (row.visibility !== before.visibility) {
      await emitSecurityEvent(
        {
          action: published ? "conversation.shared" : "conversation.unshared",
          workspaceId: workspace.id,
          actorId: user.id,
          resource: { kind: "conversation", id },
        },
        session
      );
    }
    return {
      success: true,
      data: { shared: published, ref: published ? shareRef(row) : null },
    };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/**
 * Saves one assistant reply as a document artifact, so a useful answer
 * doesn't only live in a conversation. This is the manual counterpart
 * to a `saveArtifact` tool: same destination (`@intelligo-dev/core`'s
 * document persistence), same `/artifacts` page, just driven
 * by the reader instead of the model.
 *
 * The message id becomes the document id, which makes saving the same
 * reply twice a new *version* of one artifact rather than a duplicate.
 *
 * The content is the stored reply's text, read from the reader's own
 * conversation: the page names the message, it does not supply what the
 * message said.
 */
export async function saveMessageAsArtifact(params: {
  conversationId: string;
  messageId: string;
  title?: string;
}): Promise<ChatActionResult<{ id: string; title: string }>> {
  const t = await getTranslations("chat");
  const input = parseArtifactInput(params);
  if (!input) return { success: false, error: t("actions.invalidArtifact") };

  try {
    const scoped = await actor();
    const stored = await getMessage(
      scoped,
      input.conversationId,
      input.messageId
    );
    // Absent while the reply is still streaming, and always when the
    // deployment stores transcripts itself (`persist`) or not at all.
    if (!stored) {
      return { success: false, error: t("actions.unstoredArtifact") };
    }
    if (stored.role !== "assistant") {
      return { success: false, error: t("actions.invalidArtifact") };
    }

    const [message] = toUIMessages([stored]);
    const content = message ? messageText(message.parts) : "";
    if (!content) {
      return { success: false, error: t("actions.emptyArtifact") };
    }

    const title =
      input.title?.trim() ||
      deriveArtifactTitle(content) ||
      t("artifactCard.untitled");

    const saved = await saveDocument(scoped, {
      id: input.messageId,
      title,
      content,
      kind: "text",
      conversationId: input.conversationId,
    });
    revalidatePath("/artifacts");
    return { success: true, data: { id: saved.id, title: saved.title } };
  } catch (error) {
    return { success: false, error: friendlyError(t, error) };
  }
}

type ArtifactInput = {
  conversationId: string;
  messageId: string;
  title?: string;
};

/** The ids and optional title `saveMessageAsArtifact` reads, or null. */
function parseArtifactInput(value: unknown): ArtifactInput | null {
  if (typeof value !== "object" || value === null) return null;
  const { conversationId, messageId, title } = value as Record<string, unknown>;
  if (typeof conversationId !== "string" || !conversationId) return null;
  if (typeof messageId !== "string" || !messageId) return null;
  if (title !== undefined && typeof title !== "string") return null;
  return { conversationId, messageId, ...(title ? { title } : {}) };
}

/** A message's text parts, joined the way the thread shows them. */
function messageText(parts: ReadonlyArray<unknown>): string {
  return parts
    .flatMap((part) => {
      const { type, text } = part as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? [text] : [];
    })
    .join("\n\n")
    .trim();
}

/** Every version of a document the canvas shows, newest first. */
export async function listArtifactVersions(
  documentId: string
): Promise<ChatActionResult<Array<{ createdAt: string; content: string }>>> {
  try {
    const versions = await getDocumentVersions(await actor(), documentId);
    return {
      success: true,
      data: versions.map((version) => ({
        createdAt: version.createdAt,
        content: version.content ?? "",
      })),
    };
  } catch (error) {
    return {
      success: false,
      error: friendlyError(await getTranslations("chat"), error),
    };
  }
}

/** An edit in the canvas becomes a new version of the document. */
export async function saveArtifactVersion(params: {
  documentId: string;
  title: string;
  kind: string;
  content: string;
}): Promise<ChatActionResult<{ id: string }>> {
  const t = await getTranslations("chat");
  const version = parseArtifactVersion(params);
  if (!version) return { success: false, error: t("actions.invalidArtifact") };
  try {
    const saved = await saveDocument(await actor(), {
      id: version.documentId,
      title: version.title,
      content: version.content,
      kind: version.kind,
    });
    revalidatePath("/artifacts");
    return { success: true, data: { id: saved.id } };
  } catch (error) {
    return { success: false, error: friendlyError(t, error) };
  }
}

type ArtifactVersion = {
  documentId: string;
  title: string;
  kind: string;
  content: string;
};

/** The four strings a new document version is made of, or null. */
function parseArtifactVersion(value: unknown): ArtifactVersion | null {
  if (typeof value !== "object" || value === null) return null;
  const { documentId, title, kind, content } = value as Record<string, unknown>;
  if (typeof documentId !== "string" || !documentId) return null;
  if (typeof title !== "string" || typeof kind !== "string") return null;
  if (typeof content !== "string") return null;
  return { documentId, title, kind, content };
}

const MAX_ARTIFACT_TITLE = 60;

/** First line of the reply, trimmed to something list-sized; "" when there is none. */
function deriveArtifactTitle(content: string): string {
  const line =
    content
      .split("\n")
      .map((value) => value.replace(/^#+\s*/, "").trim())
      .find(Boolean) ?? "";
  if (!line) return "";
  return line.length <= MAX_ARTIFACT_TITLE
    ? line
    : `${line.slice(0, MAX_ARTIFACT_TITLE - 1).trimEnd()}…`;
}
