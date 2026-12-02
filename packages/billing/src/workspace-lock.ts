/**
 * The workspace lock, and how long a transaction waits for it.
 *
 * Admission, a hold's extension, settlement and a credit adjustment each
 * take one advisory lock per workspace for the length of their
 * transaction, so a balance read under it cannot be spent by another
 * before it is written. The wait for that lock is unbounded by default:
 * a transaction that stalls while holding it makes every later one for
 * that workspace wait on a pooled connection.
 *
 * `setWorkspaceLockTimeout(ms)` bounds the wait. A transaction that
 * cannot have the lock in that time fails with Postgres' `55P03`:
 * admission and extension answer `workspace_busy`, settlement tries
 * again. Unset, nothing here changes what a transaction does.
 */

import { db } from "@intelligo-dev/core/db";
import { createRegistryRef } from "@intelligo-dev/core/registry";
import { sql } from "drizzle-orm";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const timeout = createRegistryRef<number | null>(
  "billing/workspace-lock-timeout",
  null
);

/**
 * How long, in milliseconds, a billing transaction waits for its
 * workspace's lock; `null` (the default) waits as long as it takes.
 * Called once from the composition root. A value well under the route's
 * time limit and above a settlement's usual length: a few seconds.
 */
export function setWorkspaceLockTimeout(ms: number | null): void {
  if (ms !== null && !(Number.isInteger(ms) && ms > 0)) {
    throw new Error(
      `setWorkspaceLockTimeout takes a positive whole number of milliseconds, or null; got ${String(ms)}.`
    );
  }
  timeout.set(ms);
}

/**
 * Take `key`'s lock for the rest of `tx`. With a timeout set, the wait
 * is bounded for this transaction only (`SET LOCAL`), and the lock
 * taken, the bound is lifted again: it is for this wait, not for the
 * row locks the transaction takes afterwards.
 */
export async function lockWorkspace(tx: Tx, key: string): Promise<void> {
  const ms = timeout.get();
  if (ms === null) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
    return;
  }
  // SET takes no bind parameter; `ms` is a checked integer.
  await tx.execute(sql.raw(`SET LOCAL lock_timeout = ${ms}`));
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
  await tx.execute(sql.raw(`SET LOCAL lock_timeout = 0`));
}

/** Postgres gave up waiting for a lock (`lock_not_available`). */
export function isLockTimeout(error: unknown): boolean {
  for (
    let current = error, depth = 0;
    current && depth < 4;
    current = (current as { cause?: unknown }).cause, depth++
  ) {
    if ((current as { code?: unknown }).code === "55P03") return true;
  }
  return false;
}

const LOCK_ATTEMPTS = 3;

/**
 * Run a transaction that must happen, again when its lock was not free
 * in time: three tries, then the lock timeout is the caller's error.
 * Safe because the wait fails before the transaction has written.
 */
export async function withLockRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= LOCK_ATTEMPTS || !isLockTimeout(error)) throw error;
    }
  }
}

/** When a caller refused as busy may come back: a moment from now. */
export function busyRetryAt(now = new Date()): Date {
  return new Date(now.getTime() + 1_000);
}

export const WORKSPACE_BUSY_REASON =
  "Another request for this workspace is being settled; try again in a moment.";
