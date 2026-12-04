import "server-only";

/**
 * Integration health: each check reports a status, one actionable line and
 * the numbers behind it. Built-in checks cover the database, job queue and
 * execution settlement; payment, mail and model providers are the product's
 * and arrive through `registerIntegrationProbe` from the composition root.
 */

import { db } from "@intelligo-dev/core/db";
import {
  createRegistry,
  describeComposition,
} from "@intelligo-dev/core/registry";
import { executions as executionsTable } from "@intelligo-dev/executions";
import { jobs } from "@intelligo-dev/jobs";
import { and, eq, gte, inArray, lt, or, sql } from "drizzle-orm";

import { assertPlatformAdmin } from "./gate";
import { checkMaintenance } from "./maintenance";

export type HealthStatus = "ok" | "degraded" | "down" | "unconfigured";

export type IntegrationHealth = {
  /** Stable machine key — "database", "jobs", "stripe". */
  key: string;
  label: string;
  status: HealthStatus;
  /** One line telling a human what to do about it. */
  detail: string;
  metrics?: Record<string, number | string>;
};

export type IntegrationProbe = {
  key: string;
  label: string;
  check: () => Promise<Omit<IntegrationHealth, "key" | "label">>;
};

const probes = createRegistry<IntegrationProbe>("admin/health-probes");

/**
 * Register a product-owned integration check.
 *
 * Re-registering a key replaces it, so a composition root that runs
 * twice does not double the list.
 */
export function registerIntegrationProbe(probe: IntegrationProbe): void {
  probes.set(probe.key, probe);
}

export function clearIntegrationProbes(): void {
  probes.clear();
}

/** The names Postgres gives UTC. */
const UTC_NAMES = new Set(["UTC", "ETC/UTC", "GMT", "ETC/GMT", "UCT", "ZULU"]);

/** How long a job may sit pending before the worker is presumed dead. */
const JOB_BACKLOG_WARN_MS = 15 * 60_000;
/** An execution stuck between running and settled past this is unsettled. */
const UNSETTLED_MS = 10 * 60_000;

async function checkDatabase(): Promise<
  Omit<IntegrationHealth, "key" | "label">
> {
  const startedAt = Date.now();
  // One round trip for both questions: is it there, and what time does
  // it keep.
  const answer = (await db.execute(
    sql`select current_setting('TimeZone') as tz`
  )) as unknown;
  const latencyMs = Date.now() - startedAt;

  // node-postgres answers `{ rows }`; a driver may answer the rows.
  const rows = Array.isArray(answer)
    ? answer
    : (answer as { rows?: unknown[] } | undefined)?.rows;
  const timeZone = (rows?.[0] as { tz?: unknown } | undefined)?.tz;
  // The schema's timestamps carry no zone, so rows the database stamps
  // (`now()`) and rows the app stamps agree only on UTC. Off it, a fresh
  // execution looks stale, a job looks due hours early or late, and a
  // pending local payment is never settled, all without an error.
  if (typeof timeZone === "string" && !UTC_NAMES.has(timeZone.toUpperCase())) {
    return {
      status: "down",
      detail:
        `The database keeps time in ${timeZone}, and the schema's timestamps carry no zone. ` +
        `Run ALTER DATABASE <name> SET timezone TO 'UTC'; and reconnect.`,
      metrics: { latencyMs, timeZone },
    };
  }

  return {
    status: latencyMs > 1_000 ? "degraded" : "ok",
    detail:
      latencyMs > 1_000
        ? `Round-trip took ${latencyMs}ms — check the database region and pooling.`
        : `Round-trip ${latencyMs}ms.`,
    metrics: { latencyMs },
  };
}

async function checkJobs(): Promise<Omit<IntegrationHealth, "key" | "label">> {
  const staleBefore = new Date(Date.now() - JOB_BACKLOG_WARN_MS);

  const [[pending], [stale], [failed]] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)` })
      .from(jobs)
      .where(inArray(jobs.status, ["pending", "running"])),
    db
      .select({ n: sql<number>`count(*)` })
      .from(jobs)
      .where(
        or(
          and(eq(jobs.status, "pending"), lt(jobs.runAt, staleBefore)),
          // A job still `running` this long belongs to a worker that died.
          and(eq(jobs.status, "running"), lt(jobs.startedAt, staleBefore))
        )
      ),
    db
      .select({ n: sql<number>`count(*)` })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, "failed"),
          gte(jobs.finishedAt, new Date(Date.now() - 24 * 60 * 60_000))
        )
      ),
  ]);

  const pendingCount = Number(pending?.n ?? 0);
  const staleCount = Number(stale?.n ?? 0);
  const failedCount = Number(failed?.n ?? 0);

  // A backlog of jobs whose run time has long passed means nothing is
  // draining the queue — a far more urgent signal than a big backlog.
  if (staleCount > 0) {
    return {
      status: "down",
      detail: `${staleCount} job(s) overdue or stuck running for more than 15 minutes — no worker appears to be draining the queue.`,
      metrics: {
        pending: pendingCount,
        overdue: staleCount,
        failed24h: failedCount,
      },
    };
  }

  return {
    status: failedCount > 0 ? "degraded" : "ok",
    detail:
      failedCount > 0
        ? `${failedCount} job(s) exhausted their retries in the last 24h.`
        : `${pendingCount} job(s) queued, none overdue.`,
    metrics: { pending: pendingCount, overdue: 0, failed24h: failedCount },
  };
}

async function checkSettlement(): Promise<
  Omit<IntegrationHealth, "key" | "label">
> {
  const cutoff = new Date(Date.now() - UNSETTLED_MS);

  const [unsettled] = await db
    .select({ n: sql<number>`count(*)` })
    .from(executionsTable)
    .where(
      and(
        inArray(executionsTable.status, ["running", "settling"]),
        lt(executionsTable.startedAt, cutoff)
      )
    );

  const count = Number(unsettled?.n ?? 0);

  // Unsettled executions are held credit nobody has charged or
  // released — the money is neither the customer's nor ours.
  return {
    status: count > 0 ? "degraded" : "ok",
    detail:
      count > 0
        ? `${count} execution(s) never settled — credit is still held against them.`
        : "Every execution older than 10 minutes has settled.",
    metrics: { unsettled: count },
  };
}

/**
 * What the composition root bound in this process: each registry that
 * holds something with its count, and each that holds nothing. A seam
 * the app expected to fill and reads here as empty is a composition
 * root that did not run in this process. Keys and counts only.
 */
async function checkComposition(): Promise<
  Omit<IntegrationHealth, "key" | "label">
> {
  // The probe list is this page's own, not something an app composes.
  const registries = describeComposition().filter(
    (registry) => registry.key !== "admin/health-probes"
  );
  const bound = registries.filter((registry) => registry.bound);
  const empty = registries.filter((registry) => !registry.bound);
  const metrics = { bound: bound.length, empty: empty.length };
  if (bound.length === 0) {
    return {
      status: "unconfigured",
      detail:
        "Nothing is bound in this process: the composition root has not run here.",
      metrics,
    };
  }
  return {
    status: "ok",
    detail:
      `Bound: ${bound.map((r) => `${r.key} (${r.size})`).join(", ")}.` +
      (empty.length > 0
        ? ` Nothing bound to: ${empty.map((r) => r.key).join(", ")}.`
        : ""),
    metrics,
  };
}

const BUILT_IN: IntegrationProbe[] = [
  { key: "composition", label: "Composition", check: checkComposition },
  { key: "database", label: "Database", check: checkDatabase },
  { key: "jobs", label: "Job queue", check: checkJobs },
  { key: "settlement", label: "Execution settlement", check: checkSettlement },
  // Last, and one query: whether the scheduled route still runs.
  { key: "maintenance", label: "Maintenance", check: () => checkMaintenance() },
];

/**
 * Run every check, for a platform admin only: the rows carry raw error
 * messages and platform-wide counts. A probe that fails is reported as
 * `down` with its own error message rather than thrown, because the page
 * exists to be readable while things are broken.
 */
export async function getIntegrationHealth(): Promise<IntegrationHealth[]> {
  await assertPlatformAdmin();
  return runIntegrationProbes();
}

/**
 * The same checks with no gate of their own, for a caller that brings
 * one: a route behind `withCronSecret` that a monitor polls, a deploy
 * script. Never behind a page or a public route: the rows carry raw
 * error messages and platform-wide counts.
 */
export async function runIntegrationProbes(): Promise<IntegrationHealth[]> {
  const all = [...BUILT_IN, ...probes.values()];

  return Promise.all(
    all.map(async ({ key, label, check }) => {
      try {
        return { key, label, ...(await check()) };
      } catch (error) {
        return {
          key,
          label,
          status: "down" as const,
          detail: error instanceof Error ? error.message : String(error),
        };
      }
    })
  );
}
