/**
 * The job queue's drain: the route a scheduler calls so the jobs your
 * code enqueues are run.
 *
 * The framework hosts no worker. Mount a scheduler at GET /api/cron/jobs
 * with `Authorization: Bearer $CRON_SECRET`, every minute. On Vercel,
 * `intelligo add jobs` writes the `crons` entry to vercel.json when the
 * app has none, and Vercel sends the header itself; Vercel Hobby runs a
 * cron at most once a day, so there, or on any other host, call the
 * route from a scheduler of your own —
 *
 *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
 *     https://your-app.example/api/cron/jobs
 *
 * One call claims jobs one at a time until none is due or the deadline
 * passes, so no job is claimed that the route has no time left to run.
 * A handler that throws puts its job back, a minute later per attempt,
 * and a job out of attempts is listed on the admin console's operations
 * page, with a retry button.
 *
 * The handlers are yours, in lib/job-handlers.ts. This file is yours
 * too: raise `concurrency` when the jobs are independent, or drain a
 * second queue beside it.
 */

import { drain } from "@intelligo-dev/jobs";
import { createLogger } from "@intelligo-dev/core/logger";
import { withCronSecret } from "@intelligo-dev/next/route";

import { composeIntelligo } from "@/lib/intelligo";
import { handlers } from "@/lib/job-handlers";

const log = createLogger("cron.jobs");

export const maxDuration = 60;

/** Stop claiming this long into the run, well inside `maxDuration`. */
const DEADLINE_MS = 45_000;

export const GET = withCronSecret(async () => {
  composeIntelligo();
  const result = await drain(handlers, {
    untilEmpty: true,
    deadlineMs: DEADLINE_MS,
  });
  if (result.failed > 0 || result.unhandled.length > 0) {
    log.warn("The drain left jobs unfinished", { ...result });
  }
  return Response.json(result);
});
