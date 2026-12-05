/**
 * What each kind of job does. `enqueue({ kind, workspaceId, payload })`
 * puts work on the queue from anywhere that can reach the database;
 * the drain route (app/api/cron/jobs/route.ts) runs the handler named
 * by `kind`.
 *
 * A handler runs once per attempt, so write it to be safe to run again.
 * One that throws puts the job back; after its last attempt the job is
 * `failed` and keeps the error.
 *
 * The summaries page runs a new job's first attempt itself, as soon as
 * it is queued. Listing its handlers here is what runs an attempt that
 * failed again.
 */

import type { JobHandler } from "@intelligo-dev/jobs";

import { summaryHandlers } from "@/lib/summaries";

export const handlers: Record<string, JobHandler> = {
  ...summaryHandlers,
};
