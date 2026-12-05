/**
 * A workspace's jobs as a page reads them: the list of what was asked
 * for, and one of them by id. Both stay inside the workspace named.
 */

import { db } from "@intelligo-dev/core/db";
import { and, desc, eq, inArray, lt } from "drizzle-orm";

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
  /** Only jobs created before this: the `createdAt` of the last one a page has. */
  before?: Date;
};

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
        options.before ? lt(jobs.createdAt, options.before) : undefined
      )
    )
    .orderBy(desc(jobs.createdAt))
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
