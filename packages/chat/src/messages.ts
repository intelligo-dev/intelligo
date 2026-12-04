/**
 * Between the rows core stores and the transcript the AI SDK renders.
 */

import type { UIMessage } from "ai";

import { ELIDED_FILE_URL, hasElidedFile } from "./elide";
import type { ChatMessageMetadata } from "./parts";

type MessageRow = {
  id: string;
  role: string;
  parts: string;
  stopReason?: string | null;
  stopCode?: string | null;
};

const STOP_REASONS: ReadonlySet<string> = new Set(["hold_refused", "aborted"]);

/** What a stored reply says of how it ended, as the metadata it streamed with. */
function stopMetadata(row: MessageRow): ChatMessageMetadata | undefined {
  if (!row.stopReason || !STOP_REASONS.has(row.stopReason)) return undefined;
  return {
    stopReason: row.stopReason as NonNullable<
      ChatMessageMetadata["stopReason"]
    >,
    ...(row.stopCode ? { stopCode: row.stopCode } : {}),
  };
}

function isChatRole(role: string): role is UIMessage["role"] {
  return role === "system" || role === "user" || role === "assistant";
}

/**
 * Stored `messages.parts` is a JSON string; a
 * row that fails to parse is dropped rather than failing the whole
 * conversation. Tool-role rows are not part of the UI transcript.
 */
export function toUIMessages(rows: ReadonlyArray<MessageRow>): UIMessage[] {
  const out: UIMessage[] = [];
  for (const row of rows) {
    if (!isChatRole(row.role)) continue;
    try {
      const parts = JSON.parse(row.parts) as unknown;
      if (!Array.isArray(parts)) continue;
      const metadata = stopMetadata(row);
      out.push({
        id: row.id,
        role: row.role,
        parts,
        // A reply that ended early says so again when it is read back.
        ...(metadata ? { metadata } : {}),
      });
    } catch {
      // A corrupt row costs one message, not the conversation.
    }
  }
  return out;
}

/** The last message when it is the user's turn, else null. */
export function lastUserMessage(
  messages: ReadonlyArray<UIMessage>
): UIMessage | null {
  const last = messages[messages.length - 1];
  return last?.role === "user" ? last : null;
}

/**
 * Puts back the files a client elided from earlier messages
 * (`elideEarlierFiles`), taking each from the stored copy of its
 * message: the n-th file part takes the stored message's n-th file.
 * The stored copy must have the same role, and each file it gives back
 * must pass `accepts` as a file of that role. A part with no stored file
 * to take — the message was never stored, or the deployment persists
 * elsewhere — is dropped, so the model sees the message without it
 * rather than a placeholder.
 */
export function restoreElidedFiles(
  messages: UIMessage[],
  stored: ReadonlyArray<UIMessage>,
  accepts: (
    part: { mediaType?: unknown; url?: unknown },
    role: UIMessage["role"]
  ) => boolean
): UIMessage[] {
  const byId = new Map(stored.map((message) => [message.id, message]));
  return messages.map((message) => {
    if (!hasElidedFile(message)) return message;
    const copy = byId.get(message.id);
    const files = (copy?.role === message.role ? copy.parts : []).filter(
      (part) => part.type === "file"
    );
    let fileIndex = 0;
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type !== "file") {
        parts.push(part);
        continue;
      }
      const original = files[fileIndex++];
      if ((part as { url?: unknown }).url !== ELIDED_FILE_URL) {
        parts.push(part);
      } else if (original && accepts(original, message.role)) {
        parts.push(original);
      }
    }
    return { ...message, parts };
  });
}
