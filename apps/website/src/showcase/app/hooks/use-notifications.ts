"use client";

/**
 * The bell's unread count and recent list, polled every 60s while the
 * tab is in view and paused while `paused` is true. Mutations are
 * optimistic.
 *
 * Pass `initialCount`/`initialNotifications` when a server component
 * already fetched them; omit both and the hook fetches on mount.
 */

import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import {
  getUnreadCount,
  getUnreadNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationData,
} from "@showcase/actions/notifications";

const POLL_INTERVAL_MS = 60_000;
const RECENT_LIMIT = 10;

export interface UseNotificationsOptions {
  initialCount?: number;
  initialNotifications?: NotificationData[];
  /** Skip the next poll tick while true (e.g. the bell dropdown is open). */
  paused?: boolean;
}

export interface UseNotificationsResult {
  notifications: NotificationData[];
  unreadCount: number;
  isPending: boolean;
  markRead: (id: string) => void;
  markAllRead: () => void;
  refresh: () => void;
}

export function useNotifications(
  options: UseNotificationsOptions = {}
): UseNotificationsResult {
  const [notifications, setNotifications] = useState<NotificationData[]>(
    options.initialNotifications ?? []
  );
  const [unreadCount, setUnreadCount] = useState(options.initialCount ?? 0);
  const [isPending, startTransition] = useTransition();

  const pausedRef = useRef(options.paused ?? false);
  pausedRef.current = options.paused ?? false;

  // Only ever read once: whether the caller handed us a starting point
  // decides if we fetch on mount, independent of later prop changes.
  const hadInitialData = useRef(options.initialNotifications !== undefined);

  const refresh = useCallback(() => {
    startTransition(async () => {
      const [countResult, listResult] = await Promise.all([
        getUnreadCount(),
        getUnreadNotifications(RECENT_LIMIT),
      ]);
      if (countResult.success) setUnreadCount(countResult.data);
      if (listResult.success) setNotifications(listResult.data);
    });
  }, []);

  useEffect(() => {
    // Runs once on mount; `refresh` is a stable useCallback.
    if (!hadInitialData.current) refresh();
  }, [refresh]);

  useEffect(() => {
    // A tab nobody is looking at has no bell to keep current: it skips
    // its ticks, and asks once on coming back if one was due.
    let askedAt = Date.now();
    const ask = () => {
      askedAt = Date.now();
      refresh();
    };
    const interval = setInterval(() => {
      if (pausedRef.current || document.visibilityState === "hidden") return;
      ask();
    }, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible" || pausedRef.current) return;
      if (Date.now() - askedAt >= POLL_INTERVAL_MS) ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const markRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
    startTransition(async () => {
      await markNotificationRead(id);
    });
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
    startTransition(async () => {
      await markAllNotificationsRead();
    });
  }, []);

  return {
    notifications,
    unreadCount,
    isPending,
    markRead,
    markAllRead,
    refresh,
  };
}
