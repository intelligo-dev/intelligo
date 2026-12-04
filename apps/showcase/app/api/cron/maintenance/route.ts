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
 * What one run does, and why each step exists:
 *
 * - **Reconcile stale executions.** A row still `running` or `settling`
 *   past the chat route's `maxDuration` is usage nobody finished
 *   accounting for. `executions.reconcile` confirms a charge the
 *   ledger already holds, re-runs settlement from the recorded usage,
 *   or fails an abandoned run and releases its hold.
 * - **Drop expired reservations.** Admission already ignores them; this
 *   is table hygiene.
 * - **Drop old rate-limit buckets.** Same.
 * - **Expire trials and send reminders.** `hasActiveTrial` checks the
 *   end date inline, so admission is safe without this — feature
 *   access and the reminder emails are what it drives.
 * - **Return lapsed plan grants to free.** A plan granted with an end
 *   (`grantPlan({ days })`, a one-time local payment) stays on until
 *   this step moves it back.
 * - **Prune finished jobs** older than a week.
 * - **Prune read notifications** older than 90 days. Unread ones stay.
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

import { timingSafeEqual } from "node:crypto";

import {
  cleanupExpiredReservations,
  cleanupRateLimitEntries,
  processExpiredPlanGrants,
  processTrialExpirations,
} from "@intelligo-dev/billing";
import { eraseActorFromAuditEvents } from "@intelligo-dev/audit";
import { purgeDeletedAccounts } from "@intelligo-dev/auth";
import { sweepAttachments } from "@intelligo-dev/core/attachments";
import { pruneNotifications } from "@intelligo-dev/core/notifications";
import {
  getStorageAdapter,
  hasStorageAdapter,
} from "@intelligo-dev/core/storage";
import { findStaleExecutions } from "@intelligo-dev/executions";
import { pruneJobs } from "@intelligo-dev/jobs";
import { createLogger } from "@intelligo-dev/core/logger";

import { releaseStaleHolds } from "@/lib/budget";
import { composeIntelligo, executions } from "@/lib/intelligo";

const log = createLogger("cron.maintenance");

export const maxDuration = 60;

/** Executions older than this and still non-terminal are reconciled. */
const STALE_AFTER_MS = 10 * 60_000;
/** Finished jobs older than this are pruned. */
const PRUNE_JOBS_AFTER_MS = 7 * 24 * 60 * 60_000;
/** Read notifications older than this are pruned. */
const PRUNE_NOTIFICATIONS_AFTER_MS = 90 * 24 * 60 * 60_000;
/** An upload no conversation claimed within this long is deleted. */
const UNCLAIMED_UPLOAD_AFTER_MS = 24 * 60 * 60_000;

/** Constant-time bearer comparison; length is compared too. */
function bearerMatches(header: string | null, secret: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const token = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  if (token.length !== expected.length) return false;
  return timingSafeEqual(token, expected);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) {
    log.error("CRON_SECRET missing or shorter than 32 chars — refusing");
    return new Response("Forbidden", { status: 403 });
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  composeIntelligo();
  const errors: string[] = [];
  const step = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`${name} failed`, { error: message });
      errors.push(`${name}: ${message}`);
      return null;
    }
  };

  const stale = await step("findStaleExecutions", () =>
    findStaleExecutions(new Date(Date.now() - STALE_AFTER_MS))
  );
  const reconciled: Record<string, number> = {};
  for (const row of stale ?? []) {
    const result = await step(`reconcile ${row.id}`, () =>
      executions.reconcile(row.id, { abandonRunningAfterMs: STALE_AFTER_MS })
    );
    if (result) reconciled[result.action] = (reconciled[result.action] ?? 0) + 1;
  }

  const summary = {
    staleExecutions: stale?.length ?? 0,
    reconciled,
    expiredReservationsDeleted: await step("cleanupExpiredReservations", cleanupExpiredReservations),
    rateLimitEntriesDeleted: await step("cleanupRateLimitEntries", cleanupRateLimitEntries),
    trials: await step("processTrialExpirations", processTrialExpirations),
    planGrants: await step("processExpiredPlanGrants", processExpiredPlanGrants),
    jobsPruned: await step("pruneJobs", () =>
      pruneJobs(new Date(Date.now() - PRUNE_JOBS_AFTER_MS))
    ),
    notificationsPruned: await step("pruneNotifications", () =>
      pruneNotifications(new Date(Date.now() - PRUNE_NOTIFICATIONS_AFTER_MS))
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
    // A process that died mid-run leaves its spend hold behind.
    spendHoldsReleased: await step("releaseStaleHolds", () => releaseStaleHolds()),
    errors,
  };

  log.info("Maintenance run", summary);
  return Response.json(summary, { status: errors.length ? 207 : 200 });
}
