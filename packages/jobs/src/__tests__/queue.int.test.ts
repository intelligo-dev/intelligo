/**
 * The queue against a real database: what a claimed row looks like to a
 * handler, and whether a failing job stops at `maxAttempts`. The unit
 * tests mock the claim, so neither the row shape nor the `timestamp`
 * round trip is visible to them.
 *
 * Runs only when TEST_PG_URL is set; DATABASE_URL must point at the same
 * database, because the queue queries through `@intelligo-dev/core/db`.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

import {
  drain,
  enqueue,
  getJob,
  listJobs,
  pruneJobs,
  reportProgress,
  retryFailedJobs,
  retryJob,
} from "../index";
import type { Job } from "../db/schema";

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

d("job queue (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const kind = `jobs-it-${Date.now()}`;

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.query(`DELETE FROM jobs WHERE kind LIKE $1`, [`${kind}%`]);
    await client.end();
  });

  it("hands the handler a camelCase job with its own fields", async () => {
    const id = await enqueue({
      kind: `${kind}.shape`,
      payload: { n: 1 },
      maxAttempts: 4,
    });
    let seen: Job | undefined;

    await drain({ [`${kind}.shape`]: async (job) => void (seen = job) });

    expect(seen).toMatchObject({
      id,
      kind: `${kind}.shape`,
      payload: { n: 1 },
      attempts: 1,
      maxAttempts: 4,
      workspaceId: null,
    });
    expect(seen!.runAt).toBeInstanceOf(Date);
  });

  it("claims only the kinds a drain names, and leaves the rest untouched", async () => {
    const wanted = await enqueue({ kind: `${kind}.wanted` });
    const other = await enqueue({ kind: `${kind}.other` });
    const ran: string[] = [];
    const handlers = {
      [`${kind}.wanted`]: async (job: Job) => void ran.push(job.id),
      [`${kind}.other`]: async (job: Job) => void ran.push(job.id),
    };

    const result = await drain(handlers, { kinds: [`${kind}.wanted`] });

    expect(ran).toEqual([wanted]);
    expect(result.claimed).toBe(1);
    const { rows } = await client.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM jobs WHERE id = $1`,
      [other]
    );
    expect(rows[0]).toEqual({ status: "pending", attempts: 0 });
    await client.query(`DELETE FROM jobs WHERE id = $1`, [other]);
  });

  it("starts work at once and runs it again after a failure: enqueue under a key, then drain its kind", async () => {
    const bootstrap = `${kind}.bootstrap`;
    let attempts = 0;
    const handlers = {
      [bootstrap]: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("billing was down");
      },
    };
    /** What a product binds as a durable delivery. */
    const deliver = async (workspaceId: string) => {
      const id = await enqueue({
        kind: bootstrap,
        payload: { workspaceId },
        dedupeKey: workspaceId,
      });
      await drain(handlers, { kinds: [bootstrap], limit: 1 });
      return id;
    };

    const id = await deliver("ws-bootstrap");
    // The first attempt ran now, failed, and is waiting to be run again.
    expect(attempts).toBe(1);
    expect(await deliver("ws-bootstrap")).toBe(id);
    expect(attempts).toBe(1);

    // The scheduled drain, once the wait is over.
    // A minute back, not `now()`: the queue compares `run_at` with this
    // process's clock, which may be behind the database's.
    await client.query(
      `UPDATE jobs SET run_at = now() - interval '1 minute' WHERE id = $1`,
      [id]
    );
    await drain(handlers);

    expect(attempts).toBe(2);
    const { rows } = await client.query<{ status: string }>(
      `SELECT status FROM jobs WHERE id = $1`,
      [id]
    );
    expect(rows[0]?.status).toBe("succeeded");
  });

  it("claims a job enqueued now, on any host time zone", async () => {
    await enqueue({ kind: `${kind}.due` });
    const result = await drain({ [`${kind}.due`]: async () => {} });
    expect(result.succeeded).toBe(1);
  });

  it("fails a job for good once it reaches maxAttempts", async () => {
    const id = await enqueue({ kind: `${kind}.fail`, maxAttempts: 1 });

    await drain({
      [`${kind}.fail`]: async () => {
        throw new Error("down");
      },
    });

    const { rows } = await client.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM jobs WHERE id = $1`,
      [id]
    );
    expect(rows[0]).toEqual({ status: "failed", attempts: 1 });
  });

  it("claims a job its worker abandoned mid-run", async () => {
    const id = await enqueue({ kind: `${kind}.abandoned` });
    await client.query(
      `UPDATE jobs SET status = 'running', attempts = 1,
              started_at = (now() AT TIME ZONE 'utc') - interval '1 hour'
        WHERE id = $1`,
      [id]
    );

    const result = await drain({ [`${kind}.abandoned`]: async () => {} });

    expect(result.succeeded).toBe(1);
  });

  it("fails an abandoned job that has used its attempts instead of running it again", async () => {
    const id = await enqueue({ kind: `${kind}.killer`, maxAttempts: 2 });
    await client.query(
      `UPDATE jobs SET status = 'running', attempts = 2,
              started_at = (now() AT TIME ZONE 'utc') - interval '1 hour'
        WHERE id = $1`,
      [id]
    );
    let ran = false;

    await drain({ [`${kind}.killer`]: async () => void (ran = true) });

    expect(ran).toBe(false);
    const { rows } = await client.query<{ status: string }>(
      `SELECT status FROM jobs WHERE id = $1`,
      [id]
    );
    expect(rows[0]!.status).toBe("failed");
  });

  it("holds one job at a time, so a handler that takes the worker down strands only its own", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 5; index++) {
      ids.push(await enqueue({ kind: `${kind}.poison` }));
    }

    // The first handler never returns: the worker is as good as dead.
    // The drain is left hanging, as a killed function would leave it.
    let started = 0;
    void drain(
      {
        [`${kind}.poison`]: () => {
          started += 1;
          return new Promise<void>(() => {});
        },
      },
      { limit: 5 }
    );
    for (let wait = 0; wait < 100 && started === 0; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(started).toBe(1);

    const { rows } = await client.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM jobs WHERE id = ANY($1)`,
      [ids]
    );
    const running = rows.filter((row) => row.status === "running");
    const waiting = rows.filter((row) => row.status === "pending");
    // One job is the dead worker's. The other four were never claimed:
    // no attempt spent, nothing to wait out before another worker runs them.
    expect(running).toHaveLength(1);
    expect(waiting).toHaveLength(4);
    expect(waiting.every((row) => row.attempts === 0)).toBe(true);

    // Out of the way of the suites after this one, which share the queue.
    await client.query(`DELETE FROM jobs WHERE id = ANY($1)`, [ids]);
  });

  it("enqueues inside the caller's transaction: kept when it commits, gone when it rolls back", async () => {
    const { db } = await import("@intelligo-dev/core/db");
    const count = async (name: string) =>
      Number(
        (
          await client.query<{ n: string }>(
            `SELECT count(*) AS n FROM jobs WHERE kind = $1`,
            [name]
          )
        ).rows[0]!.n
      );

    await db.transaction(async (tx) => {
      await enqueue({ kind: `${kind}.kept` }, { tx });
      // Not visible outside the transaction until it commits.
      expect(await count(`${kind}.kept`)).toBe(0);
    });
    expect(await count(`${kind}.kept`)).toBe(1);

    await expect(
      db.transaction(async (tx) => {
        await enqueue({ kind: `${kind}.undone` }, { tx });
        throw new Error("the product's own write failed");
      })
    ).rejects.toThrow("the product's own write failed");
    expect(await count(`${kind}.undone`)).toBe(0);

    await client.query(`DELETE FROM jobs WHERE kind = $1`, [`${kind}.kept`]);
  });

  it("runs each job once when several workers and two drains take from the queue together", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 12; index++) {
      ids.push(await enqueue({ kind: `${kind}.together` }));
    }
    const ran: string[] = [];
    const handlers = {
      [`${kind}.together`]: async (job: Job) => {
        ran.push(job.id);
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
    };

    const results = await Promise.all([
      drain(handlers, { concurrency: 3, untilEmpty: true }),
      drain(handlers, { concurrency: 3, untilEmpty: true }),
    ]);

    expect([...ran].sort()).toEqual([...ids].sort());
    expect(results[0]!.succeeded + results[1]!.succeeded).toBe(12);
    const { rows } = await client.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM jobs WHERE id = ANY($1)`,
      [ids]
    );
    expect(
      rows.every((row) => row.status === "succeeded" && row.attempts === 1)
    ).toBe(true);
  });

  it("runs every due job up to its limit, each claimed as the one before it ends", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 4; index++) {
      ids.push(await enqueue({ kind: `${kind}.many` }));
    }
    const ran: string[] = [];

    const result = await drain(
      {
        [`${kind}.many`]: async (job) => {
          ran.push(job.id);
        },
      },
      { limit: 3 }
    );

    expect(ran).toHaveLength(3);
    expect(result).toMatchObject({ claimed: 3, succeeded: 3, deferred: 0 });
    const { rows } = await client.query<{ status: string }>(
      `SELECT status FROM jobs WHERE id = ANY($1)`,
      [ids]
    );
    expect(rows.filter((row) => row.status === "pending")).toHaveLength(1);
  });

  it("leaves the outcome of a worker that reclaimed a running job", async () => {
    const id = await enqueue({ kind: `${kind}.reclaimed` });

    await drain({
      [`${kind}.reclaimed`]: async () => {
        await client.query(
          `UPDATE jobs SET started_at = (now() AT TIME ZONE 'utc') + interval '1 minute',
                  status = 'succeeded'
            WHERE id = $1`,
          [id]
        );
        throw new Error("late failure");
      },
    });

    const { rows } = await client.query<{
      status: string;
      last_error: string | null;
    }>(`SELECT status, last_error FROM jobs WHERE id = $1`, [id]);
    expect(rows[0]).toEqual({ status: "succeeded", last_error: null });
  });

  it("prunes succeeded and failed jobs past their cutoffs", async () => {
    const old = `(now() AT TIME ZONE 'utc') - interval '30 days'`;
    const ids = {
      succeeded: await enqueue({ kind: `${kind}.prune` }),
      failed: await enqueue({ kind: `${kind}.prune` }),
      recentFailed: await enqueue({ kind: `${kind}.prune` }),
      pending: await enqueue({ kind: `${kind}.prune-pending` }),
    };
    await client.query(
      `UPDATE jobs SET status = 'succeeded', finished_at = ${old} WHERE id = $1`,
      [ids.succeeded]
    );
    await client.query(
      `UPDATE jobs SET status = 'failed', finished_at = ${old} WHERE id = $1`,
      [ids.failed]
    );
    await client.query(
      `UPDATE jobs SET status = 'failed', finished_at = (now() AT TIME ZONE 'utc')
        WHERE id = $1`,
      [ids.recentFailed]
    );

    const deleted = await pruneJobs(new Date(Date.now() - 7 * 86_400_000));

    expect(deleted).toBeGreaterThanOrEqual(2);
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM jobs WHERE id = ANY($1)`,
      [Object.values(ids)]
    );
    expect(rows.map((r) => r.id).sort()).toEqual(
      [ids.recentFailed, ids.pending].sort()
    );
  });

  it("keeps failed jobs until their own cutoff when one is given", async () => {
    const id = await enqueue({ kind: `${kind}.prune-kept` });
    await client.query(
      `UPDATE jobs SET status = 'failed',
              finished_at = (now() AT TIME ZONE 'utc') - interval '10 days'
        WHERE id = $1`,
      [id]
    );

    await pruneJobs(new Date(Date.now() - 7 * 86_400_000), {
      failedBefore: new Date(Date.now() - 30 * 86_400_000),
    });

    const { rowCount } = await client.query(
      `SELECT 1 FROM jobs WHERE id = $1`,
      [id]
    );
    expect(rowCount).toBe(1);
  });

  it("does not queue a second job under a key that is still waiting", async () => {
    const name = `${kind}.dedupe`;
    const first = await enqueue({ kind: name, dedupeKey: "ws-1" });
    const second = await enqueue({ kind: name, dedupeKey: "ws-1" });
    const other = await enqueue({ kind: name, dedupeKey: "ws-2" });

    expect(second).toBe(first);
    expect(other).not.toBe(first);
    const { rowCount } = await client.query(
      `SELECT 1 FROM jobs WHERE kind = $1`,
      [name]
    );
    expect(rowCount).toBe(2);
  });

  it("queues under a key again once the job that held it has finished", async () => {
    const name = `${kind}.dedupe-done`;
    const first = await enqueue({ kind: name, dedupeKey: "k" });
    await drain({ [name]: async () => {} });

    const second = await enqueue({ kind: name, dedupeKey: "k" });

    expect(second).not.toBe(first);
  });

  it("keeps a key to its kind", async () => {
    const a = await enqueue({ kind: `${kind}.dedupe-a`, dedupeKey: "k" });
    const b = await enqueue({ kind: `${kind}.dedupe-b`, dedupeKey: "k" });
    expect(b).not.toBe(a);
  });

  it("puts a failed job back in the queue with its attempts returned", async () => {
    const name = `${kind}.retry`;
    const id = await enqueue({ kind: name, maxAttempts: 1 });
    await drain({
      [name]: async () => {
        throw new Error("down");
      },
    });

    expect(await retryJob(id)).toBe(true);

    const { rows } = await client.query<{
      status: string;
      attempts: number;
      finished_at: Date | null;
    }>(`SELECT status, attempts, finished_at FROM jobs WHERE id = $1`, [id]);
    expect(rows[0]).toEqual({
      status: "pending",
      attempts: 0,
      finished_at: null,
    });
    const result = await drain({ [name]: async () => {} });
    expect(result.succeeded).toBe(1);
  });

  it("retries only a job that failed", async () => {
    const name = `${kind}.retry-pending`;
    const id = await enqueue({
      kind: name,
      runAt: new Date(Date.now() + 3_600_000),
    });

    expect(await retryJob(id)).toBe(false);
    expect(await retryJob("no-such-job")).toBe(false);
  });

  it("leaves a failed job alone while another holds its key", async () => {
    const name = `${kind}.retry-dedupe`;
    const failed = await enqueue({
      kind: name,
      dedupeKey: "k",
      maxAttempts: 1,
    });
    await drain({
      [name]: async () => {
        throw new Error("down");
      },
    });
    await enqueue({
      kind: name,
      dedupeKey: "k",
      runAt: new Date(Date.now() + 3_600_000),
    });

    expect(await retryJob(failed)).toBe(false);
  });

  it("retries every failed job of a kind, and says how many", async () => {
    const name = `${kind}.retry-all`;
    await enqueue({ kind: name, maxAttempts: 1 });
    await enqueue({ kind: name, maxAttempts: 1 });
    await drain({
      [name]: async () => {
        throw new Error("down");
      },
    });

    expect(await retryFailedJobs({ kind: name })).toBe(2);
    expect(await retryFailedJobs({ kind: name })).toBe(0);
  });

  it("claims nothing once its deadline has passed, so no attempt is spent", async () => {
    const id = await enqueue({ kind: `${kind}.late` });

    const result = await drain(
      { [`${kind}.late`]: async () => {} },
      { deadlineMs: 0 }
    );

    expect(result).toMatchObject({ claimed: 0, deferred: 0 });
    const { rows } = await client.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM jobs WHERE id = $1`,
      [id]
    );
    expect(rows[0]).toEqual({ status: "pending", attempts: 0 });
  });

  describe("work a person asked for and comes back to", () => {
    const stamp = Date.now();
    const workspaceA = `jobs-it-ws-a-${stamp}`;
    const workspaceB = `jobs-it-ws-b-${stamp}`;
    const asker = `jobs-it-user-a-${stamp}`;
    const colleague = `jobs-it-user-b-${stamp}`;

    beforeAll(async () => {
      for (const id of [workspaceA, workspaceB]) {
        await client.query(
          `INSERT INTO organization (id, name) VALUES ($1, $1)`,
          [id]
        );
      }
      for (const id of [asker, colleague]) {
        await client.query(
          `INSERT INTO users (id, name, email) VALUES ($1, $1, $2)`,
          [id, `${id}@example.test`]
        );
      }
    });

    afterAll(async () => {
      await client.query(`DELETE FROM organization WHERE id = ANY($1)`, [
        [workspaceA, workspaceB],
      ]);
      await client.query(`DELETE FROM users WHERE id = ANY($1)`, [
        [asker, colleague],
      ]);
    });

    it("keeps what the handler returned as the job's result", async () => {
      const name = `${kind}.result`;
      const id = await enqueue({ kind: name, workspaceId: workspaceA });

      await drain({ [name]: async () => ({ documentId: "doc_1", pages: 3 }) });

      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job).toMatchObject({
        status: "succeeded",
        result: { documentId: "doc_1", pages: 3 },
      });
    });

    it("leaves the result empty for a handler that returns nothing", async () => {
      const name = `${kind}.no-result`;
      const id = await enqueue({ kind: name, workspaceId: workspaceA });

      await drain({ [name]: async () => {} });

      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job).toMatchObject({ status: "succeeded", result: null });
    });

    it("shows where a running job is, to a reader in another request", async () => {
      const name = `${kind}.progress`;
      const id = await enqueue({ kind: name, workspaceId: workspaceA });
      let midRun: Job | null = null;

      await drain({
        [name]: async (job) => {
          expect(await reportProgress(job, { done: 2, of: 5 })).toBe(true);
          midRun = await getJob(id, { workspaceId: workspaceA });
        },
      });

      expect(midRun).toMatchObject({
        status: "running",
        progress: { done: 2, of: 5 },
      });
    });

    it("takes no progress from a worker that no longer holds the job", async () => {
      const name = `${kind}.progress-lost`;
      const id = await enqueue({ kind: name, workspaceId: workspaceA });
      let stale: Job | undefined;
      await drain({ [name]: async (job) => void (stale = job) });

      expect(await reportProgress(stale!, { done: 9, of: 9 })).toBe(false);

      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job!.progress).toBeNull();
    });

    it("starts a retried job with no progress and no result", async () => {
      const name = `${kind}.progress-retry`;
      const id = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        maxAttempts: 1,
      });
      await drain({
        [name]: async (job) => {
          await reportProgress(job, { done: 1, of: 2 });
          throw new Error("down");
        },
      });
      const failed = await getJob(id, { workspaceId: workspaceA });
      expect(failed).toMatchObject({
        status: "failed",
        progress: { done: 1, of: 2 },
      });

      await retryJob(id);

      const retried = await getJob(id, { workspaceId: workspaceA });
      expect(retried).toMatchObject({ status: "pending", progress: null });
    });

    it("lists a workspace's jobs newest first, and no other workspace's", async () => {
      const name = `${kind}.list`;
      const first = await enqueue({ kind: name, workspaceId: workspaceA });
      await client.query(
        `UPDATE jobs SET created_at = now() - interval '1 minute' WHERE id = $1`,
        [first]
      );
      const second = await enqueue({ kind: name, workspaceId: workspaceA });
      await enqueue({ kind: name, workspaceId: workspaceB });

      const listed = await listJobs({ workspaceId: workspaceA, kinds: [name] });

      expect(listed.map((job) => job.id)).toEqual([second, first]);
    });

    it("lists one person's jobs when asked for theirs", async () => {
      const name = `${kind}.list-mine`;
      const mine = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        userId: asker,
      });
      await enqueue({ kind: name, workspaceId: workspaceA, userId: colleague });
      await enqueue({ kind: name, workspaceId: workspaceA });

      const listed = await listJobs({
        workspaceId: workspaceA,
        userId: asker,
        kinds: [name],
      });

      expect(listed.map((job) => job.id)).toEqual([mine]);
      expect(listed[0]!.userId).toBe(asker);
    });

    it("lists only the kinds asked for, and pages by the oldest it returned", async () => {
      const name = `${kind}.list-page`;
      const ids: string[] = [];
      for (let minutes = 3; minutes >= 1; minutes--) {
        const id = await enqueue({ kind: name, workspaceId: workspaceA });
        await client.query(
          `UPDATE jobs SET created_at = now() - make_interval(mins => $2) WHERE id = $1`,
          [id, minutes]
        );
        ids.push(id);
      }
      await enqueue({ kind: `${kind}.list-other`, workspaceId: workspaceA });

      const page = await listJobs({
        workspaceId: workspaceA,
        kinds: [name],
        limit: 2,
      });
      const rest = await listJobs({
        workspaceId: workspaceA,
        kinds: [name],
        limit: 2,
        before: page[1],
      });

      expect(page.map((job) => job.id)).toEqual([ids[2], ids[1]]);
      expect(rest.map((job) => job.id)).toEqual([ids[0]]);
    });

    it("pages through jobs created at the same moment without losing one", async () => {
      // Jobs enqueued in one transaction share the database's clock to
      // the microsecond, which a Date cannot carry.
      const name = `${kind}.list-tie`;
      const ids: string[] = [];
      for (let n = 0; n < 5; n++) {
        ids.push(await enqueue({ kind: name, workspaceId: workspaceA }));
      }
      await client.query(
        `UPDATE jobs SET created_at = '2026-12-01 10:00:00.123456' WHERE kind = $1`,
        [name]
      );

      const seen: string[] = [];
      let before: Job | undefined;
      for (;;) {
        const page = await listJobs({
          workspaceId: workspaceA,
          kinds: [name],
          limit: 2,
          before,
        });
        if (page.length === 0) break;
        seen.push(...page.map((job) => job.id));
        before = page[page.length - 1];
      }

      expect(seen).toHaveLength(5);
      expect([...seen].sort()).toEqual([...ids].sort());
    });

    it("ends a job whose result cannot be stored, and does not run it again", async () => {
      const name = `${kind}.unstorable`;
      const id = await enqueue({ kind: name, workspaceId: workspaceA });
      let runs = 0;
      const handlers = {
        [name]: async () => {
          runs += 1;
          // Postgres takes no NUL byte in jsonb.
          return { text: "a\u0000b" };
        },
      };

      await drain(handlers, { kinds: [name] });
      await client.query(
        `UPDATE jobs SET started_at = now() - interval '2 hours' WHERE id = $1 AND status = 'running'`,
        [id]
      );
      await drain(handlers, { kinds: [name] });

      expect(runs).toBe(1);
      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job).toMatchObject({ status: "succeeded", result: null });
    });

    it("records a failure whose message cannot be stored", async () => {
      const name = `${kind}.unstorable-error`;
      const id = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        maxAttempts: 1,
      });

      await drain(
        {
          [name]: async () => {
            throw new Error("bad\u0000byte");
          },
        },
        { kinds: [name] }
      );

      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job).toMatchObject({ status: "failed", lastError: "badbyte" });
    });

    it("answers false, not an error, when a retry loses its dedupe key to a job queued at the same time", async () => {
      const name = `${kind}.retry-race`;
      const id = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        dedupeKey: "one",
        maxAttempts: 1,
      });
      await drain(
        {
          [name]: async () => {
            throw new Error("no");
          },
        },
        { kinds: [name] }
      );

      // Another session holds the key in a transaction it has not
      // committed: the retry cannot see it and waits on the index.
      const other = new Client({ connectionString: PG_URL });
      await other.connect();
      try {
        await other.query("BEGIN");
        await other.query(
          `INSERT INTO jobs (id, kind, workspace_id, dedupe_key) VALUES ($3, $1, $2, 'one')`,
          [name, workspaceA, `${id}-rival`]
        );
        const retried = retryJob(id);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await other.query("COMMIT");

        expect(await retried).toBe(false);
      } finally {
        await other.end();
      }
    });

    it("reads a job only within its workspace, and only as its asker when one is named", async () => {
      const name = `${kind}.get`;
      const id = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        userId: asker,
      });

      expect(await getJob(id, { workspaceId: workspaceB })).toBeNull();
      expect(
        await getJob(id, { workspaceId: workspaceA, userId: colleague })
      ).toBeNull();
      expect(
        await getJob(id, { workspaceId: workspaceA, userId: asker })
      ).toMatchObject({ id, userId: asker });
    });

    it("keeps the job when the person who asked for it is deleted", async () => {
      const name = `${kind}.asker-gone`;
      const gone = `jobs-it-user-gone-${stamp}`;
      await client.query(
        `INSERT INTO users (id, name, email) VALUES ($1, $1, $2)`,
        [gone, `${gone}@example.test`]
      );
      const id = await enqueue({
        kind: name,
        workspaceId: workspaceA,
        userId: gone,
      });

      await client.query(`DELETE FROM users WHERE id = $1`, [gone]);

      const job = await getJob(id, { workspaceId: workspaceA });
      expect(job).toMatchObject({ id, userId: null });
    });
  });
});
