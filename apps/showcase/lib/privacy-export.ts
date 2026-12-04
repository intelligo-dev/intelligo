import "server-only";

/**
 * Privacy export seam — consumer-owned, server-side.
 *
 * The export on the privacy page holds what the framework's identity
 * service keeps about the caller: facts, memories, the profile snapshot
 * and the audit trail. What the product itself keeps about them — its
 * own tables, their conversations, their documents — is added here, and
 * arrives in the downloaded file under `product`.
 *
 * Return `null` (the default) and the export is the identity data alone.
 * Whatever is returned must be JSON-serialisable, and every read must
 * filter by the `workspaceId` and `userId` it is given: this is one
 * person's data, never the workspace's.
 *
 *   import { getMessages, listConversations } from "@intelligo-dev/core/conversations";
 *
 *   export async function exportProductData(actor: PrivacyExportActor) {
 *     const chats = await listConversations(actor, { limit: 10_000 });
 *     return {
 *       conversations: await Promise.all(
 *         chats.map(async (chat) => ({
 *           ...chat,
 *           messages: await getMessages(actor, chat.id),
 *         }))
 *       ),
 *     };
 *   }
 */

export interface PrivacyExportActor {
  workspaceId: string;
  userId: string;
}

export async function exportProductData(
  _actor: PrivacyExportActor
): Promise<Record<string, unknown> | null> {
  return null;
}
