import "server-only";

/**
 * The maintenance heartbeat: a scheduled route records that it ran, and
 * the health check says when it stopped.
 *
 * A cron that no longer fires fails nothing. Stale executions keep
 * their credit holds, trials do not expire, deleted accounts are not
 * purged, and no request errors. `recordMaintenanceRun` is the last
 * line of the maintenance route; `checkMaintenance` is a built-in
 * health check.
 */

import { db } from "@intelligo-dev/core/db";
import { maintenanceRuns } from "@intelligo-dev/core/db/schema";
import { createRegistryRef } from "@intelligo-dev/core/registry";
import { eq, sql } from "drizzle-orm";

import type { IntegrationHealth } from "./health";

/** The name the maintenance route records itself under. */
export const MAINTENANCE_RUN = "maintenance";

const MINUTE = 60_000;
/** How often the maintenance route is expected, unless the app says otherwise. */
const DEFAULT_EVERY_MS = 5 * MINUTE;
/** This many expected runs missed is a scheduler that stopped, not a late run. */
const MISSED_RUNS = 3;

const cadence = createRegistryRef<number>(
  "admin/maintenance-cadence",
  DEFAULT_EVERY_MS
);

/**
 * How often this deployment runs the maintenance route, when that is
 * not every five minutes: the health check allows three missed runs
 * before it reads the scheduler as stopped. From the composition root.
 */
export function setMaintenanceCadence(everyMs: number): void {
  if (!Number.isFinite(everyMs) || everyMs <= 0) {
    throw new Error(`everyMs must be above zero, got ${everyMs}.`);
  }
  cadence.set(everyMs);
}

/**
 * Record that a scheduled route ran, under its own name. One row per
 * name; a run that failed leaves the time of the last good one as it
 * was. `summary` is what the route reports: counts and error messages,
 * no user data.
 */
export async function recordMaintenanceRun(
  name: string,
  run: { ok: boolean; summary?: Record<string, unknown> }
): Promise<void> {
  const now = new Date();
  await db
    .insert(maintenanceRuns)
    .values({
      name,
      lastRunAt: now,
      ok: run.ok,
      lastOkAt: run.ok ? now : null,
      summary: run.summary ?? null,
    })
    .onConflictDoUpdate({
      target: maintenanceRuns.name,
      set: {
        lastRunAt: now,
        ok: run.ok,
        summary: run.summary ?? null,
        ...(run.ok ? { lastOkAt: now } : {}),
      },
    });
}

function minutes(ms: number): string {
  const whole = Math.round(ms / MINUTE);
  return `${whole} minute${whole === 1 ? "" : "s"}`;
}

/**
 * Whether the scheduled route is still running: `unconfigured` with no
 * run on record, `down` once three expected runs are missed, `degraded`
 * when the last run finished with errors.
 */
export async function checkMaintenance(
  options: { name?: string; everyMs?: number } = {}
): Promise<Omit<IntegrationHealth, "key" | "label">> {
  const name = options.name ?? MAINTENANCE_RUN;
  const everyMs = options.everyMs ?? cadence.get();
  const [run] = await db
    .select({
      lastRunAt: maintenanceRuns.lastRunAt,
      ok: maintenanceRuns.ok,
      summary: maintenanceRuns.summary,
      // The age is taken where the time was written.
      ageMs: sql<string>`extract(epoch from (now() - ${maintenanceRuns.lastRunAt})) * 1000`,
    })
    .from(maintenanceRuns)
    .where(eq(maintenanceRuns.name, name));

  if (!run?.lastRunAt) {
    return {
      status: "unconfigured",
      detail:
        "No run is on record. Schedule GET /api/cron/maintenance; a route written before the template recorded its runs needs recordMaintenanceRun as its last step.",
    };
  }

  const ageMs = Math.max(0, Number(run.ageMs));
  const metrics = { minutesSinceLastRun: Math.round(ageMs / MINUTE) };
  if (ageMs > MISSED_RUNS * everyMs) {
    return {
      status: "down",
      detail: `The last run was ${minutes(ageMs)} ago and one is expected every ${minutes(everyMs)}: the scheduler has stopped calling the route, or its secret no longer matches.`,
      metrics,
    };
  }
  if (!run.ok) {
    const errors = (run.summary as { errors?: unknown } | null)?.errors;
    const first = Array.isArray(errors) ? String(errors[0] ?? "") : "";
    return {
      status: "degraded",
      detail: `The last run finished with errors${first ? `: ${first}` : "."}`,
      metrics,
    };
  }
  return {
    status: "ok",
    detail: `Last run ${minutes(ageMs)} ago.`,
    metrics,
  };
}
