/**
 * Pruning what authentication leaves behind.
 *
 * Better-Auth removes an expired session when someone presents it, and
 * a verification token when it is used. A session nobody comes back
 * with and a token nobody clicks stay for ever: one row per sign-in and
 * per email sent, on the two tables every request reads.
 */

import { lt } from "drizzle-orm";

import { db } from "@intelligo-dev/core/db";
import { sessions, verifications } from "@intelligo-dev/core/db/schema";

/** How long after its expiry a row is kept by default: a week. */
const DEFAULT_EXPIRED_FOR_MS = 7 * 24 * 60 * 60_000;

/**
 * Delete sessions and verification tokens that expired more than
 * `expiredForMs` ago (a week by default), every user's. For the
 * maintenance route; returns how many of each went.
 *
 * Nothing still valid is ever deleted: the age is counted from the
 * row's own expiry, and a negative one is refused. Invitations are left
 * alone; an expired one is still shown to the admin who can send it
 * again.
 */
export async function pruneExpiredAuthRows(
  options: { expiredForMs?: number; now?: Date } = {}
): Promise<{ sessions: number; verifications: number }> {
  const expiredForMs = options.expiredForMs ?? DEFAULT_EXPIRED_FOR_MS;
  if (!Number.isFinite(expiredForMs) || expiredForMs < 0) {
    throw new Error(
      `expiredForMs must be zero or more, got ${expiredForMs}: a negative age would delete rows that are still valid.`
    );
  }
  const before = new Date((options.now ?? new Date()).getTime() - expiredForMs);

  const [deletedSessions, deletedVerifications] = await Promise.all([
    db.delete(sessions).where(lt(sessions.expiresAt, before)),
    db.delete(verifications).where(lt(verifications.expiresAt, before)),
  ]);
  return {
    sessions: deletedSessions.rowCount ?? 0,
    verifications: deletedVerifications.rowCount ?? 0,
  };
}
