/**
 * Jobs that ran out of attempts: the list an operator reads, and
 * putting one, or all of a kind, back in the queue.
 */

import { db } from "@intelligo-dev/core/db";
import { and, desc, eq, sql } from "drizzle-orm";

import { jobs } from "./db/schema";

/** Jobs that exhausted their attempts, newest first — surfaced in the admin console. */
export async function listFailedJobs(limit = 50) {
  return db
    .select()
    .from(jobs)
    .where(eq(jobs.status, "failed"))
    .orderBy(desc(jobs.finishedAt))
    .limit(limit);
}

/**
 * Puts a failed job back in the queue, due now and with its attempts
 * returned. False when the job is not `failed`, or when another job
 * already waits or runs under its dedupe key.
 */
export async function retryJob(id: string): Promise<boolean> {
  try {
    return await putBack(id);
  } catch (error) {
    // A job queued under the same key while this statement ran: the
    // check below could not see it, and the index refused the retry.
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  for (let at: unknown = error, depth = 0; at && depth < 5; depth++) {
    if ((at as { code?: unknown }).code === "23505") return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

async function putBack(id: string): Promise<boolean> {
  const { rowCount } = await db
    .update(jobs)
    .set({
      status: "pending",
      attempts: 0,
      runAt: new Date(),
      startedAt: null,
      finishedAt: null,
      progress: null,
      result: null,
    })
    .where(
      and(
        eq(jobs.id, id),
        eq(jobs.status, "failed"),
        sql`not exists (
          select 1 from jobs as holder
          where holder.kind = ${jobs.kind}
            and holder.dedupe_key = ${jobs.dedupeKey}
            and holder.status in ('pending', 'running')
        )`
      )
    );
  return (rowCount ?? 0) > 0;
}

const RETRY_BATCH = 500;

/**
 * Retries failed jobs, of one kind or of every kind, oldest failure
 * first and at most `limit` (default 500) a call. Returns how many
 * went back in the queue.
 */
export async function retryFailedJobs(
  options: { kind?: string; limit?: number } = {}
): Promise<number> {
  const failed = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.status, "failed"),
        options.kind === undefined ? undefined : eq(jobs.kind, options.kind)
      )
    )
    .orderBy(jobs.finishedAt)
    .limit(options.limit ?? RETRY_BATCH);

  // One at a time: two failed jobs can share a dedupe key, and only the
  // first of them may take it.
  let retried = 0;
  for (const { id } of failed) {
    if (await retryJob(id)) retried += 1;
  }
  return retried;
}
