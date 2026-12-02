/**
 * Maintenance route: the periodic work the framework relies on.
 *
 * Mount a scheduler at GET /api/cron/maintenance with
 * `Authorization: Bearer $CRON_SECRET` every five minutes. A stale
 * execution is reconciled once it is ten minutes old, so the cadence
 * decides how long an abandoned run keeps its credit hold.
 *
 * On Vercel, `intelligo add maintenance` writes the `crons` entry to
 * vercel.json (`0-59/5 * * * *`) when the app has none, and Vercel
 * sends the header itself. Vercel Hobby runs a cron at most once a day
 * and refuses a deployment that asks for more: on Hobby, or on any
 * other host, drop the entry and call the route from a scheduler of
 * your own —
 *
 *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
 *     https://your-app.example/api/cron/maintenance
 *
 * What one run does, in this order, and why each step exists:
 *
 * - **Expire trials and send reminders.** `hasActiveTrial` checks the
 *   end date inline, so admission is safe without this — feature
 *   access and the reminder emails are what it drives.
 * - **Return lapsed plan grants to free.** A plan granted with an end
 *   (`grantPlan({ days })`, a one-time local payment) stays on until
 *   this step moves it back.
 * - **Reconcile stale executions**, oldest first, within a time budget.
 *   A row still `running` or `settling` past the chat route's
 *   `maxDuration` is usage nobody finished accounting for.
 *   `executions.reconcile` confirms a charge the ledger already holds,
 *   re-runs settlement from the recorded usage, or fails an abandoned
 *   run and releases its hold. What the budget leaves is reported as
 *   `reconcileDeferred` and taken up by the next run.
 * - **Drop expired reservations.** Admission already ignores them; this
 *   is table hygiene.
 * - **Drop old rate-limit buckets.** Same.
 * - **Prune finished jobs** older than a week.
 * - **Prune read notifications** older than 90 days. Unread ones stay.
 * - **Prune sessions and verification tokens** that expired more than a
 *   week ago. Better-Auth removes one only when someone presents it;
 *   the rest would stay for ever.
 * - **Record the run.** The `maintenance` health check reads it and
 *   reports `down` once three expected runs are missed. It expects one
 *   every five minutes; a deployment on another schedule says so with
 *   `setMaintenanceCadence` in lib/intelligo.ts.
 * - **Purge deleted accounts** whose grace period
 *   (`ACCOUNT_DELETION_GRACE_DAYS`, 30 by default) has ended: the user
 *   row goes, with their private data; usage and billing rows stay
 *   unattributed, and both audit trails forget who they were.
 * - **Delete what uploads leave behind**, when a storage adapter is
 *   bound: uploads no conversation claimed within a day, and the
 *   objects of attachment rows deleted since — by a deleted chat, or a
 *   workspace or user deletion cascading — which the database queues.
 *
 * Draining the job queue is NOT done here: `drain` needs your handlers,
 * so give it its own route (or call it below once you have some).
 *
 * This file is yours. Add product maintenance to it freely.
 */

import {
  cleanupExpiredReservations,
  cleanupRateLimitEntries,
  processExpiredPlanGrants,
  processTrialExpirations,
} from "@intelligo-dev/billing";
import { eraseActorFromAuditEvents } from "@intelligo-dev/audit";
import { MAINTENANCE_RUN, recordMaintenanceRun } from "@intelligo-dev/admin";
import {
  pruneExpiredAuthRows,
  purgeDeletedAccounts,
} from "@intelligo-dev/auth";
import { sweepAttachments } from "@intelligo-dev/core/attachments";
import { pruneNotifications } from "@intelligo-dev/core/notifications";
import {
  getStorageAdapter,
  hasStorageAdapter,
} from "@intelligo-dev/core/storage";
import { findStaleExecutions } from "@intelligo-dev/executions";
import { pruneJobs } from "@intelligo-dev/jobs";
import { createLogger } from "@intelligo-dev/core/logger";
import { withCronSecret } from "@intelligo-dev/next/route";

import { composeIntelligo, executions } from "@/lib/intelligo";

const log = createLogger("cron.maintenance");

export const maxDuration = 60;

/**
 * Executions older than this and still non-terminal are reconciled.
 * Keep it above the longest run the app allows: a run still going when
 * it is reconciled is settled at what it had spent by then.
 */
const STALE_AFTER_MS = 10 * 60_000;
/**
 * How long one run spends reconciling before it moves on, well inside
 * `maxDuration`: the steps after it are the ones that must not starve.
 */
const RECONCILE_BUDGET_MS = 35_000;
/** Finished jobs older than this are pruned. */
const PRUNE_JOBS_AFTER_MS = 7 * 24 * 60 * 60_000;
/** Read notifications older than this are pruned. */
const PRUNE_NOTIFICATIONS_AFTER_MS = 90 * 24 * 60 * 60_000;
/** An upload no conversation claimed within this long is deleted. */
const UNCLAIMED_UPLOAD_AFTER_MS = 24 * 60 * 60_000;

// `withCronSecret` answers 401 to a caller without the bearer secret,
// and 403 to everyone while CRON_SECRET is unset or under 32 characters.
export const GET = withCronSecret(async () => {
  composeIntelligo();
  const errors: string[] = [];
  const startedAt = Date.now();
  const step = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      log.error(`${name} failed`, { error });
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };

  // What has a date on it comes first: a trial that ended, a plan grant
  // that lapsed. Both are quick, and neither may wait behind a backlog.
  const trials = await step("processTrialExpirations", processTrialExpirations);
  const planGrants = await step("processExpiredPlanGrants", processExpiredPlanGrants);

  // Then the stale executions, oldest first, for as long as the budget
  // lasts. After an incident there can be more than one run settles;
  // what is left is counted and taken up by the next run, instead of
  // this one being killed at `maxDuration` with every later step unrun.
  const stale = await step("findStaleExecutions", () =>
    findStaleExecutions(new Date(Date.now() - STALE_AFTER_MS))
  );
  const reconciled: Record<string, number> = {};
  let reconcileDeferred = 0;
  for (const [index, row] of (stale ?? []).entries()) {
    if (Date.now() - startedAt > RECONCILE_BUDGET_MS) {
      reconcileDeferred = (stale ?? []).length - index;
      break;
    }
    const result = await step(`reconcile ${row.id}`, () =>
      executions.reconcile(row.id, { abandonRunningAfterMs: STALE_AFTER_MS })
    );
    if (result) reconciled[result.action] = (reconciled[result.action] ?? 0) + 1;
  }

  const summary = {
    staleExecutions: stale?.length ?? 0,
    reconciled,
    reconcileDeferred,
    expiredReservationsDeleted: await step("cleanupExpiredReservations", cleanupExpiredReservations),
    rateLimitEntriesDeleted: await step("cleanupRateLimitEntries", cleanupRateLimitEntries),
    trials,
    planGrants,
    jobsPruned: await step("pruneJobs", () =>
      pruneJobs(new Date(Date.now() - PRUNE_JOBS_AFTER_MS))
    ),
    notificationsPruned: await step("pruneNotifications", () =>
      pruneNotifications(new Date(Date.now() - PRUNE_NOTIFICATIONS_AFTER_MS))
    ),
    authRowsPruned: await step("pruneExpiredAuthRows", () =>
      pruneExpiredAuthRows()
    ),
    deletedAccounts: await step("purgeDeletedAccounts", () =>
      purgeDeletedAccounts({
        beforePurge: async (userId) => {
          await eraseActorFromAuditEvents(userId);
        },
      })
    ),
    attachments: hasStorageAdapter()
      ? await step("sweepAttachments", () =>
          sweepAttachments({
            storage: getStorageAdapter(),
            olderThan: new Date(Date.now() - UNCLAIMED_UPLOAD_AFTER_MS),
          })
        )
      : null,
    errors,
  };

  // Last: that this run happened. The health check reads it, and says
  // so when the scheduler stops calling this route.
  await step("recordMaintenanceRun", () =>
    recordMaintenanceRun(MAINTENANCE_RUN, {
      ok: errors.length === 0,
      summary,
    })
  );

  log.info("Maintenance run", summary);
  return Response.json(summary, { status: errors.length ? 207 : 200 });
});
