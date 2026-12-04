/**
 * User notifications. User-scoped, not workspace-scoped, so a user sees
 * their notifications from every workspace.
 */

import { db, type DbExecutor } from "../db";
import { notifications } from "../db/schema";
import { eq, and, desc, count, lt } from "drizzle-orm";
import type { CreateNotificationParams } from "./types";

export type {
  BuiltInNotificationType,
  NotificationType,
  CreateNotificationParams,
} from "./types";

export {
  triggerQuotaNotification,
  triggerTrialNotification,
  triggerPaymentFailedNotification,
  triggerTeamMemberJoinedNotification,
} from "./triggers";

/**
 * Creates a notification. `metadata` is stored as JSON text; the returned
 * row carries it parsed, as the reads do.
 */
export async function createNotification(
  params: CreateNotificationParams,
  options: { tx?: DbExecutor } = {}
) {
  // With `tx`, part of the caller's transaction: the reader is told of
  // what was kept, and not of what was undone.
  const [notification] = await (options.tx ?? db)
    .insert(notifications)
    .values({
      userId: params.userId,
      workspaceId: params.workspaceId,
      type: params.type,
      title: params.title,
      message: params.message,
      metadata: params.metadata ? JSON.stringify(params.metadata) : null,
    })
    .returning();

  return parseMetadata(notification!);
}

/** The user's unread notifications, newest first. */
export async function getUnreadNotifications(
  userId: string,
  limit: number = 20
) {
  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(eq(notifications.userId, userId), eq(notifications.isRead, false))
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit);

  return rows.map(parseMetadata);
}

/** All of the user's notifications, newest first. */
export async function getNotifications(userId: string, limit: number = 50) {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);

  return rows.map(parseMetadata);
}

export async function getNotificationCount(userId: string): Promise<number> {
  const [result] = await db
    .select({ count: count() })
    .from(notifications)
    .where(
      and(eq(notifications.userId, userId), eq(notifications.isRead, false))
    );

  return result?.count ?? 0;
}

/** Filters on userId as well, so users can only mark their own. */
export async function markAsRead(notificationId: string, userId: string) {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.userId, userId)
      )
    );
}

export async function markAllAsRead(userId: string) {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(eq(notifications.userId, userId), eq(notifications.isRead, false))
    );
}

/**
 * Delete read notifications created before `olderThan`, every user's.
 * Unread ones stay however old. For the maintenance route; returns the
 * number deleted.
 */
export async function pruneNotifications(olderThan: Date): Promise<number> {
  // The count, not the rows: a first run on an old table deletes more
  // ids than anyone wants sent back.
  const { rowCount } = await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.isRead, true),
        lt(notifications.createdAt, olderThan)
      )
    );
  return rowCount ?? 0;
}

function parseMetadata<T extends { metadata: string | null }>(
  notification: T
): T & { metadata: Record<string, unknown> | null } {
  return {
    ...notification,
    metadata: notification.metadata
      ? (JSON.parse(notification.metadata) as Record<string, unknown>)
      : null,
  };
}
