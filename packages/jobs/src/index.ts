/**
 * @intelligo-dev/jobs — job contract plus a Postgres-backed default adapter.
 *
 * The contract is what consumers code against; the adapter is what runs
 * when nobody supplies another. Swapping in a different queue means
 * implementing `JobQueue`, not rewriting call sites.
 *
 * Claiming uses `FOR UPDATE SKIP LOCKED`, so several workers (Vercel
 * cron invocations, a long-running process, a local script) can drain
 * the same queue without double-processing.
 */

import { db, type DbExecutor } from "@intelligo-dev/core/db";
import { createLogger } from "@intelligo-dev/core/logger";
import { and, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";

import { jobs } from "./db/schema";
import type { Job } from "./db/schema";

const log = createLogger("Jobs");

const UNHANDLED_DELAY_MS = 60_000;
const ABANDONED_AFTER_MS = 30 * 60_000;

export type EnqueueInput = {
  kind: string;
  payload?: Record<string, unknown>;
  workspaceId?: string | null;
  /**
   * The person who asked for the work, when one did: `listJobs` and
   * `getJob` can then be narrowed to their own.
   */
  userId?: string | null;
  /** Delay before the job becomes claimable. */
  runAt?: Date;
  maxAttempts?: number;
  /**
   * At most one job of this kind waits or runs under a key. While one
   * does, `enqueue` adds nothing and returns that job's id: the way to
   * ask for "this workspace's sync" from several places and run it once.
   */
  dedupeKey?: string;
};

/**
 * Runs one job. `signal` aborts when the job has run for as long as the
 * queue waits before taking a `running` job for abandoned: from then on
 * another worker may claim it, so a handler that can stop should. What
 * it returns is kept as the job's `result`: the id of what it made, not
 * the thing itself.
 */
export type JobHandler = (
  job: Job,
  signal: AbortSignal
) => Promise<void | Record<string, unknown>>;

export type DrainOptions = {
  /** The most jobs one drain claims. Default 10. */
  limit?: number;
  /** Stop claiming this long after the drain began, to fit a route's time limit. */
  deadlineMs?: number;
  /**
   * Keep claiming past `limit` until nothing is due. Bound it with
   * `deadlineMs`: a queue that fills as fast as it drains never empties.
   */
  untilEmpty?: boolean;
  /**
   * How many jobs run at once. Default 1. Each is still claimed alone,
   * as its worker becomes free.
   */
  concurrency?: number;
  /**
   * How long a `running` job is left to its worker before another may
   * claim it, and when a handler's `signal` aborts. Default thirty
   * minutes; every worker draining one queue should agree on it.
   */
  abandonedAfterMs?: number;
  /**
   * Claim jobs of these kinds only. For work that should start now and
   * not at the next scheduled drain: enqueue it, then drain its kind.
   */
  kinds?: readonly string[];
};

export type JobQueue = {
  enqueue(input: EnqueueInput): Promise<string>;
  /** Claim and run up to `limit` due jobs; returns what happened. */
  drain(
    handlers: Record<string, JobHandler>,
    options?: { limit?: number }
  ): Promise<DrainResult>;
};

export type DrainResult = {
  claimed: number;
  succeeded: number;
  failed: number;
  /** Jobs whose kind had no registered handler — left pending. */
  unhandled: string[];
  /**
   * Always 0: a drain claims a job only to run it at once, so none is
   * ever claimed and put back. Kept for callers that read it.
   */
  deferred: number;
};

/**
 * Adds a job. With `tx`, the insert is part of the caller's transaction:
 * the job exists if the write it follows was kept, and not otherwise.
 */
export async function enqueue(
  input: EnqueueInput,
  options: { tx?: DbExecutor } = {}
): Promise<string> {
  const executor = options.tx ?? db;
  const values = {
    workspaceId: input.workspaceId ?? null,
    userId: input.userId ?? null,
    kind: input.kind,
    payload: input.payload ?? null,
    runAt: input.runAt ?? new Date(),
    maxAttempts: input.maxAttempts ?? 3,
  };
  if (input.dedupeKey === undefined) {
    const id = crypto.randomUUID();
    await executor.insert(jobs).values({ id, ...values });
    return id;
  }

  // The job holding the key can finish between the refused insert and
  // the read of its id; the key is then free and the insert is tried
  // once more.
  for (let attempt = 1; ; attempt++) {
    const id = crypto.randomUUID();
    const inserted = await executor
      .insert(jobs)
      .values({ id, ...values, dedupeKey: input.dedupeKey })
      .onConflictDoNothing({
        target: [jobs.kind, jobs.dedupeKey],
        where: LIVE,
      })
      .returning({ id: jobs.id });
    if (inserted[0]) return inserted[0].id;

    const [holder] = await executor
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.kind, input.kind),
          eq(jobs.dedupeKey, input.dedupeKey),
          LIVE
        )
      )
      .limit(1);
    if (holder) return holder.id;
    if (attempt >= DEDUPE_ATTEMPTS) {
      throw new Error(
        `Could not enqueue ${input.kind}: its dedupe key changed hands ${DEDUPE_ATTEMPTS} times.`
      );
    }
  }
}

/** A job that waits or runs: the rows the dedupe index covers. */
const LIVE = sql`${jobs.status} in ('pending', 'running')`;
const DEDUPE_ATTEMPTS = 3;

/**
 * Claim due jobs atomically. SKIP LOCKED means a concurrent worker
 * takes different rows rather than blocking on ours. A job whose
 * handler started more than `ABANDONED_AFTER_MS` ago and is still
 * `running` belongs to a worker that died mid-handler, and is claimed
 * again — so a handler must finish well within that.
 *
 * The `startedAt` a claim writes is the claiming worker's hold on the
 * row: every later write by that worker matches it, and a worker that
 * claims the row again writes a different one.
 */
/** A `running` row whose worker stopped: started too long ago to still be held. */
function abandonedAt(now: Date, afterMs: number) {
  return and(
    eq(jobs.status, "running"),
    lt(jobs.startedAt, new Date(now.getTime() - afterMs))
  );
}

/**
 * An abandoned job that has used its attempts — one whose handler keeps
 * killing the worker — fails here instead of being run again. Once per
 * drain, before it claims anything.
 */
async function failExhausted(abandonedAfterMs: number): Promise<void> {
  const now = new Date();
  await db
    .update(jobs)
    .set({
      status: "failed",
      finishedAt: now,
      lastError: "The worker stopped while the handler ran.",
    })
    .where(
      and(
        abandonedAt(now, abandonedAfterMs),
        gte(jobs.attempts, jobs.maxAttempts)
      )
    );
}

async function claim(
  limit: number,
  abandonedAfterMs: number,
  kinds?: readonly string[]
): Promise<{ claimed: Job[]; at: Date }> {
  const now = new Date();
  const abandoned = abandonedAt(now, abandonedAfterMs);
  const due = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        kinds ? inArray(jobs.kind, [...kinds]) : undefined,
        or(
          and(eq(jobs.status, "pending"), lte(jobs.runAt, now)),
          and(abandoned, lt(jobs.attempts, jobs.maxAttempts))
        )
      )
    )
    .orderBy(jobs.runAt)
    .limit(limit)
    .for("update", { skipLocked: true });

  const claimed = await db
    .update(jobs)
    .set({
      status: "running",
      attempts: sql`${jobs.attempts} + 1`,
      startedAt: now,
    })
    // `= ANY(ARRAY(…))`, not `IN (…)`: an array from a subquery is
    // worked out once, before the update runs. Under `IN` the planner
    // may run the subquery again for each row it tests, and a subquery
    // that skips locked rows then hands back a different row each time:
    // a claim of one took every due job.
    .where(sql`${jobs.id} = ANY(ARRAY(${due}))`)
    .returning();
  return { claimed, at: now };
}

/** Matches the row only while the worker that wrote `startedAt` holds it. */
function held(id: string, startedAt: Date) {
  return and(
    eq(jobs.id, id),
    eq(jobs.status, "running"),
    eq(jobs.startedAt, startedAt)
  );
}

const OUTCOME_WRITE_ATTEMPTS = 3;

/**
 * Write a job's outcome, retrying a failed write: a row left `running`
 * would be claimed again once abandoned and its handler run a second
 * time.
 */
async function writeOutcome(
  job: Job,
  startedAt: Date,
  fields: Partial<typeof jobs.$inferInsert>
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.update(jobs).set(fields).where(held(job.id, startedAt));
      return;
    } catch (error) {
      if (attempt >= OUTCOME_WRITE_ATTEMPTS) {
        log.error("Job outcome not recorded", {
          jobId: job.id,
          kind: job.kind,
          status: String(fields.status),
          error,
        });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 100));
    }
  }
}

/**
 * Run the due jobs, one at a time, up to `limit`. Each is claimed only
 * when the one before it has ended, so this worker never holds a job it
 * is not running: a handler that takes the worker down with it — a
 * crash, a function killed at its time limit — strands that one job,
 * and the rest stay `pending` with no attempt spent, for any worker to
 * run at once. `deadlineMs` stops claiming that long after the drain
 * began, so a run fits its route's time limit.
 */
export async function drain(
  handlers: Record<string, JobHandler>,
  options: DrainOptions = {}
): Promise<DrainResult> {
  const deadline =
    options.deadlineMs === undefined
      ? Number.POSITIVE_INFINITY
      : Date.now() + options.deadlineMs;
  const limit = options.untilEmpty
    ? Number.POSITIVE_INFINITY
    : (options.limit ?? 10);
  const abandonedAfterMs = options.abandonedAfterMs ?? ABANDONED_AFTER_MS;
  const workers = Math.max(1, Math.floor(options.concurrency ?? 1));
  const result: DrainResult = {
    claimed: 0,
    succeeded: 0,
    failed: 0,
    unhandled: [],
    deferred: 0,
  };

  await failExhausted(abandonedAfterMs);

  // Claims the workers have taken or are taking, so that together they
  // stay within the one limit.
  let taken = 0;
  const work = async (): Promise<void> => {
    while (taken < limit && Date.now() < deadline) {
      taken += 1;
      const { claimed, at } = await claim(1, abandonedAfterMs, options.kinds);
      const job = claimed[0];
      if (!job) {
        taken -= 1;
        return;
      }
      result.claimed += 1;
      try {
        await runClaimed(job, at, handlers, result, abandonedAfterMs);
      } catch (error) {
        // A bookkeeping write failed; the job stays `running` and is
        // claimed again once abandoned. The next job still runs.
        log.error("Job bookkeeping failed", {
          jobId: job.id,
          kind: job.kind,
          error,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, work));

  return result;
}

async function runClaimed(
  job: Job,
  claimedAt: Date,
  handlers: Record<string, JobHandler>,
  result: DrainResult,
  abandonedAfterMs: number
): Promise<void> {
  const handler = handlers[job.kind];

  if (!handler) {
    // Put it back rather than burning an attempt on a kind this
    // worker simply doesn't know about — another deployment might.
    // Moving `runAt` sends it behind the due jobs this worker can run,
    // so a backlog of unknown kinds cannot fill every claim.
    result.unhandled.push(job.kind);
    await db
      .update(jobs)
      .set({
        status: "pending",
        attempts: sql`${jobs.attempts} - 1`,
        startedAt: null,
        runAt: new Date(Date.now() + UNHANDLED_DELAY_MS),
      })
      .where(held(job.id, claimedAt));
    return;
  }

  // The claim's `startedAt` is this worker's hold, and the handler runs
  // at once: the clock that decides a job was abandoned starts with it.
  const startedAt = claimedAt;

  // Past this the job may be claimed by another worker; the handler is
  // told, and what it does then is its own to decide.
  const abandoned = new AbortController();
  const timer = setTimeout(() => abandoned.abort(), abandonedAfterMs);
  let failure: string | undefined;
  let returned: void | Record<string, unknown> = undefined;
  try {
    returned = await handler(job, abandoned.signal);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }

  if (failure === undefined) {
    result.succeeded += 1;
    await writeOutcome(job, startedAt, {
      status: "succeeded",
      finishedAt: new Date(),
      lastError: null,
      result: returned ?? null,
    });
    return;
  }

  const exhausted = job.attempts >= job.maxAttempts;
  result.failed += 1;
  log.error("Job failed", {
    jobId: job.id,
    kind: job.kind,
    attempt: String(job.attempts),
    exhausted: String(exhausted),
    error: failure,
  });
  await writeOutcome(job, startedAt, {
    status: exhausted ? "failed" : "pending",
    finishedAt: exhausted ? new Date() : null,
    // Back off linearly; a failing dependency shouldn't be
    // hammered every drain.
    runAt: exhausted ? job.runAt : new Date(Date.now() + job.attempts * 60_000),
    lastError: failure.slice(0, 1000),
  });
}

/**
 * Says where a running job is, for a page to show: `{ done: 2, of: 5 }`,
 * a stage name, whatever the product reads back. Called from the
 * handler with the job it was given. Replaces what was reported before,
 * and is false when this worker no longer holds the job, so a handler
 * the queue took for abandoned writes nothing over the one that
 * replaced it.
 */
export async function reportProgress(
  job: Pick<Job, "id" | "startedAt">,
  progress: Record<string, unknown>
): Promise<boolean> {
  if (!job.startedAt) return false;
  const { rowCount } = await db
    .update(jobs)
    .set({ progress })
    .where(held(job.id, job.startedAt));
  return (rowCount ?? 0) > 0;
}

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

const PRUNE_BATCH = 1_000;

/**
 * Delete finished jobs older than the cutoff — succeeded ones finished
 * before `before`, failed ones before `failedBefore` (default: the same
 * cutoff) — and return how many. Rows go in bounded batches, and only
 * their count comes back.
 */
export async function pruneJobs(
  before: Date,
  options: { failedBefore?: Date } = {}
): Promise<number> {
  const failedBefore = options.failedBefore ?? before;
  const finished = or(
    and(eq(jobs.status, "succeeded"), lte(jobs.finishedAt, before)),
    and(eq(jobs.status, "failed"), lte(jobs.finishedAt, failedBefore))
  );
  let total = 0;
  for (;;) {
    const batch = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(finished)
      .limit(PRUNE_BATCH);
    const { rowCount } = await db.delete(jobs).where(inArray(jobs.id, batch));
    const deleted = rowCount ?? 0;
    total += deleted;
    if (deleted < PRUNE_BATCH) return total;
  }
}

/** The default Postgres-backed queue. */
export const postgresJobQueue: JobQueue = { enqueue, drain };

export { getJob, listJobs } from "./read";
export type { ListJobsOptions } from "./read";
export { jobs } from "./db/schema";
export type { Job, InsertJob } from "./db/schema";
