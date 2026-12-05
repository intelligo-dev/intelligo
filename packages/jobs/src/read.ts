/**
 * A workspace's jobs as a page reads them: the list of what was asked
 * for, and one of them by id. Both stay inside the workspace named.
 */

import { db } from "@intelligo-dev/core/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { jobs } from "./db/schema";
import type { Job } from "./db/schema";

export type ListJobsOptions = {
  workspaceId: string;
  /** Only the jobs this person asked for. */
  userId?: string;
  /** Only jobs of these kinds: the ones a page knows how to show. */
  kinds?: readonly string[];
  /** The most to return. Default 50. */
  limit?: number;
  /** Only jobs older than this one: the last job a page has. */
  before?: Pick<Job, "createdAt" | "id">;
};

/**
 * A job's place in the list. Jobs enqueued in one transaction share the
 * database's clock to the microsecond, and a `Date` carries
 * milliseconds, so the list is ordered by the millisecond and then by
 * id: the next page starts exactly after the last job of this one.
 */
const createdMs = sql`date_trunc('milliseconds', ${jobs.createdAt})`;

/**
 * A workspace's jobs, newest first, whatever their status: waiting,
 * running, succeeded with their `result`, failed with their
 * `lastError`. What a "your work" page reads. `lastError` is the
 * handler's own message and is written for an operator; show a person
 * the status and keep the message for the log.
 */
export async function listJobs(options: ListJobsOptions): Promise<Job[]> {
  return db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.workspaceId, options.workspaceId),
        options.userId === undefined
          ? undefined
          : eq(jobs.userId, options.userId),
        options.kinds ? inArray(jobs.kind, [...options.kinds]) : undefined,
        options.before
          ? sql`(${createdMs}, ${jobs.id}) < (${options.before.createdAt.toISOString()}::timestamptz at time zone 'UTC', ${options.before.id})`
          : undefined
      )
    )
    .orderBy(desc(createdMs), desc(jobs.id))
    .limit(options.limit ?? 50);
}

/**
 * One job, read within the workspace it belongs to and, when `userId`
 * is given, only as the person who asked for it. Null otherwise: a job
 * of another workspace reads the same as one that does not exist.
 */
export async function getJob(
  id: string,
  scope: { workspaceId: string; userId?: string }
): Promise<Job | null> {
  const [job] = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.id, id),
        eq(jobs.workspaceId, scope.workspaceId),
        scope.userId === undefined ? undefined : eq(jobs.userId, scope.userId)
      )
    )
    .limit(1);
  return job ?? null;
}
