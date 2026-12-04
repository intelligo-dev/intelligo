/**
 * What each kind of job does. `enqueue({ kind, workspaceId, payload })`
 * puts work on the queue from anywhere that can reach the database;
 * the drain route (app/api/cron/jobs/route.ts) runs the handler named
 * by `kind`.
 *
 * A handler runs once per attempt, so write it to be safe to run again.
 * One that throws puts the job back; after its last attempt the job is
 * `failed` and keeps the error. The second argument aborts once the job
 * has run for thirty minutes, when another worker may claim it.
 *
 * The job carries the `workspaceId` it was enqueued with: scope every
 * query in a handler by it, as you would in a route.
 *
 *   import { enqueue } from "@intelligo-dev/jobs";
 *
 *   export const handlers: Record<string, JobHandler> = {
 *     "digest.send": async (job) => {
 *       await sendDigest(job.workspaceId, job.payload);
 *     },
 *     // Recurring work is a handler that enqueues its own next run.
 *     "digest.daily": async () => {
 *       await sendDailyDigests();
 *       await enqueue({
 *         kind: "digest.daily",
 *         workspaceId: null,
 *         payload: {},
 *         runAt: new Date(Date.now() + 24 * 60 * 60_000),
 *       });
 *     },
 *   };
 */

import type { JobHandler } from "@intelligo-dev/jobs";

export const handlers: Record<string, JobHandler> = {};
