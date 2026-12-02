/**
 * Job queue tests — the drain contract.
 *
 * The interesting cases are the ones that decide whether work is lost:
 * an unknown kind must go back to pending without burning an attempt,
 * a failure must retry until maxAttempts and then stop, and a handler
 * throwing must not abort the rest of the batch.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  claimed: vi.fn(),
  started: vi.fn(),
  select: vi.fn(),
  insertValues: vi.fn(),
  insert: vi.fn(),
  updateWhere: vi.fn(),
  updateSet: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
  },
}));

vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("./db/schema", () => ({
  jobs: {
    id: "id",
    status: "status",
    attempts: "attempts",
    startedAt: "startedAt",
    runAt: "runAt",
    finishedAt: "finishedAt",
  },
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...args: unknown[]) => ({ op: "and", args })),
  eq: vi.fn((col: unknown, val: unknown) => ({ op: "eq", col, val })),
  lte: vi.fn((col: unknown, val: unknown) => ({ op: "lte", col, val })),
  gte: vi.fn((col: unknown, val: unknown) => ({ op: "gte", col, val })),
  lt: vi.fn((col: unknown, val: unknown) => ({ op: "lt", col, val })),
  or: vi.fn((...args: unknown[]) => ({ op: "or", args })),
  desc: vi.fn((col: unknown) => ({ op: "desc", col })),
  inArray: vi.fn((col: unknown, val: unknown) => ({ op: "inArray", col, val })),
  sql: Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
    { raw: (s: string) => ({ sql: s }) }
  ),
}));

import { drain, enqueue } from "./index";

type FakeJob = {
  id: string;
  kind: string;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  payload: Record<string, unknown> | null;
};

function job(overrides: Partial<FakeJob> = {}): FakeJob {
  return {
    id: "j-1",
    kind: "credits.cleanup",
    attempts: 1,
    maxAttempts: 3,
    runAt: new Date("2026-08-25T00:00:00Z"),
    payload: null,
    ...overrides,
  };
}

type Cond = { op: string; col?: unknown; val?: unknown; args?: Cond[] };

/** The job id an update's where clause names, if any. */
function idOf(cond: Cond | undefined): unknown {
  if (!cond) return undefined;
  if (cond.op === "eq" && cond.col === "id") return cond.val;
  return cond.args?.map(idOf).find((v) => v !== undefined);
}

/** The startedAt value an update's where clause requires, if any. */
function heldAt(cond: Cond | undefined): unknown {
  if (!cond) return undefined;
  if (cond.op === "eq" && cond.col === "startedAt") return cond.val;
  return cond.args?.map(heldAt).find((v) => v !== undefined);
}

/** set() payload of the last update for a given job id — its outcome. */
function setFor(id: string) {
  const ids = mocks.updateWhere.mock.calls.map((c) => idOf(c[0] as Cond));
  const idx = ids.lastIndexOf(id);
  return idx >= 0
    ? (mocks.updateSet.mock.calls[idx]![0]! as Record<string, unknown>)
    : undefined;
}

/** Outcome writes: updates that set a status after the handler ran. */
function outcomeWrites(id: string) {
  return mocks.updateWhere.mock.calls
    .map((c, i) => ({
      id: idOf(c[0] as Cond),
      held: heldAt(c[0] as Cond),
      set: mocks.updateSet.mock.calls[i]![0]! as Record<string, unknown>,
    }))
    .filter((w) => w.id === id && "lastError" in w.set);
}

/** The due jobs, in order: each claim takes the next, then finds none. */
function claimable(...due: FakeJob[]) {
  mocks.claimed.mockResolvedValue([]);
  for (const next of due) mocks.claimed.mockResolvedValueOnce([next]);
}

function updateResult(cond: Cond) {
  return Object.assign(Promise.resolve(undefined), {
    returning: (fields?: unknown) =>
      fields ? mocks.started(idOf(cond)) : mocks.claimed(),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // A test that stops before the queue is empty leaves claims queued.
  mocks.claimed.mockReset();
  mocks.insert.mockReturnValue({ values: mocks.insertValues });
  mocks.insertValues.mockResolvedValue(undefined);
  mocks.update.mockReturnValue({ set: mocks.updateSet });
  mocks.updateSet.mockReturnValue({ where: mocks.updateWhere });
  // The claim returns whole rows; the per-job start returns the ids this
  // worker still holds.
  mocks.updateWhere.mockImplementation(updateResult);
  mocks.started.mockImplementation(async (id: unknown) => [{ id }]);
  const chain = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    for: () => chain,
  };
  mocks.select.mockReturnValue(chain);
});

describe("enqueue", () => {
  it("defaults to runnable now with three attempts", async () => {
    const id = await enqueue({ kind: "credits.cleanup" });

    expect(id).toBeTruthy();
    const row = mocks.insertValues.mock.calls[0]![0]! as Record<
      string,
      unknown
    >;
    expect(row).toMatchObject({ kind: "credits.cleanup", maxAttempts: 3 });
    expect(row.runAt).toBeInstanceOf(Date);
  });

  it("carries payload, workspace, and a delayed runAt", async () => {
    const runAt = new Date("2026-09-01T00:00:00Z");
    await enqueue({
      kind: "report.export",
      payload: { reportId: "r-1" },
      workspaceId: "ws-1",
      runAt,
      maxAttempts: 5,
    });

    expect(mocks.insertValues.mock.calls[0]![0]).toMatchObject({
      kind: "report.export",
      payload: { reportId: "r-1" },
      workspaceId: "ws-1",
      runAt,
      maxAttempts: 5,
    });
  });
});

describe("drain", () => {
  it("marks a handled job succeeded", async () => {
    claimable(job());
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await drain({ "credits.cleanup": handler });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
    expect(setFor("j-1")).toMatchObject({
      status: "succeeded",
      lastError: null,
    });
  });

  it("returns an unknown kind to pending without burning an attempt", async () => {
    claimable(job({ kind: "unknown.kind" }));

    const result = await drain({ "credits.cleanup": vi.fn() });

    expect(result.unhandled).toEqual(["unknown.kind"]);
    expect(result.succeeded).toBe(0);
    expect(setFor("j-1")).toMatchObject({ status: "pending" });
    expect((setFor("j-1")!.runAt as Date).getTime()).toBeGreaterThan(
      Date.now()
    );
  });

  it("reschedules a failing job with backoff while attempts remain", async () => {
    claimable(job({ attempts: 1 }));

    const result = await drain({
      "credits.cleanup": vi.fn().mockRejectedValue(new Error("upstream down")),
    });

    expect(result.failed).toBe(1);
    const fields = setFor("j-1")!;
    expect(fields.status).toBe("pending");
    expect(fields.lastError).toBe("upstream down");
    expect((fields.runAt as Date).getTime()).toBeGreaterThan(Date.now());
  });

  it("gives up once attempts reach maxAttempts", async () => {
    claimable(job({ attempts: 3, maxAttempts: 3 }));

    await drain({
      "credits.cleanup": vi.fn().mockRejectedValue(new Error("still down")),
    });

    const fields = setFor("j-1")!;
    expect(fields.status).toBe("failed");
    expect(fields.finishedAt).toBeInstanceOf(Date);
  });

  it("goes on to the next job after one handler throws", async () => {
    claimable(job({ id: "j-1" }), job({ id: "j-2" }));
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);

    const result = await drain({ "credits.cleanup": handler });

    expect(handler).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ claimed: 2, succeeded: 1, failed: 1 });
  });

  it("truncates a very long error message", async () => {
    claimable(job());

    await drain({
      "credits.cleanup": vi.fn().mockRejectedValue(new Error("x".repeat(4000))),
    });

    expect((setFor("j-1")!.lastError as string).length).toBe(1000);
  });

  it("claims a job only when the one before it has ended", async () => {
    claimable(job({ id: "j-1" }), job({ id: "j-2" }), job({ id: "j-3" }));
    const claimsWhenStarted: number[] = [];
    const handler = vi.fn(async () => {
      claimsWhenStarted.push(mocks.claimed.mock.calls.length);
    });

    const result = await drain({ "credits.cleanup": handler });

    // One claim before each handler, never the batch ahead of it.
    expect(claimsWhenStarted).toEqual([1, 2, 3]);
    expect(result).toMatchObject({ claimed: 3, succeeded: 3, deferred: 0 });
  });

  it("stops at its limit, leaving the rest unclaimed", async () => {
    claimable(job({ id: "j-1" }), job({ id: "j-2" }), job({ id: "j-3" }));
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await drain({ "credits.cleanup": handler }, { limit: 2 });

    expect(handler).toHaveBeenCalledTimes(2);
    expect(mocks.claimed).toHaveBeenCalledTimes(2);
    expect(result.claimed).toBe(2);
  });

  it("claims nothing once its deadline has passed", async () => {
    claimable(job());
    const handler = vi.fn();

    const result = await drain(
      { "credits.cleanup": handler },
      { deadlineMs: 0 }
    );

    expect(mocks.claimed).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ claimed: 0, deferred: 0 });
  });

  it("runs past its limit until the queue is empty when asked to", async () => {
    claimable(
      ...Array.from({ length: 14 }, (_, index) => job({ id: `j-${index}` }))
    );
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await drain(
      { "credits.cleanup": handler },
      { untilEmpty: true }
    );

    expect(handler).toHaveBeenCalledTimes(14);
    expect(result).toMatchObject({ claimed: 14, succeeded: 14 });
  });

  it("runs as many jobs at once as its concurrency, each still claimed alone", async () => {
    claimable(
      ...Array.from({ length: 6 }, (_, index) => job({ id: `j-${index}` }))
    );
    let running = 0;
    let most = 0;
    const handler = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
    });

    const result = await drain(
      { "credits.cleanup": handler },
      { concurrency: 3 }
    );

    expect(most).toBe(3);
    expect(handler).toHaveBeenCalledTimes(6);
    expect(result).toMatchObject({ claimed: 6, succeeded: 6, failed: 0 });
  });

  it("holds concurrent workers to one limit between them", async () => {
    claimable(
      ...Array.from({ length: 9 }, (_, index) => job({ id: `j-${index}` }))
    );
    const handler = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });

    const result = await drain(
      { "credits.cleanup": handler },
      { concurrency: 4, limit: 5 }
    );

    expect(handler).toHaveBeenCalledTimes(5);
    expect(result.claimed).toBe(5);
  });

  it("hands the handler a signal, and aborts it when the job is taken for abandoned", async () => {
    claimable(job());
    const seen: boolean[] = [];

    const result = await drain(
      {
        "credits.cleanup": async (_job, signal) => {
          seen.push(signal.aborted);
          // A handler that would run on: it stops when told the job is
          // no longer its worker's.
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve())
          );
          seen.push(signal.aborted);
          throw new Error("stopped: out of time");
        },
      },
      { abandonedAfterMs: 20 }
    );

    expect(seen).toEqual([false, true]);
    expect(result.failed).toBe(1);
  });

  it("leaves the signal alone for a handler that ends in time", async () => {
    claimable(job());
    let kept: AbortSignal | undefined;

    await drain(
      {
        "credits.cleanup": async (_job, signal) => {
          kept = signal;
        },
      },
      { abandonedAfterMs: 20 }
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(kept?.aborted).toBe(false);
  });

  it("writes the outcome only over the start its own claim stamped", async () => {
    claimable(job());

    await drain({ "credits.cleanup": vi.fn().mockResolvedValue(undefined) });

    const claim = mocks.updateSet.mock.calls.findIndex(
      (c) => (c[0] as { status?: string }).status === "running"
    );
    const stamped = (
      mocks.updateSet.mock.calls[claim]![0] as {
        startedAt: Date;
      }
    ).startedAt;
    expect(stamped).toBeInstanceOf(Date);
    const [write] = outcomeWrites("j-1");
    expect(write!.held).toEqual(stamped);
  });

  it("does not re-queue a job whose handler succeeded when the status write fails", async () => {
    claimable(job());
    let failures = 1;
    mocks.updateWhere.mockImplementation((cond: Cond) => {
      const fields = mocks.updateSet.mock.lastCall![0] as {
        status?: string;
      };
      if (fields.status === "succeeded" && failures-- > 0) {
        return Object.assign(Promise.reject(new Error("connection lost")), {
          returning: vi.fn(),
        });
      }
      return updateResult(cond);
    });
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await drain({ "credits.cleanup": handler });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ succeeded: 1, failed: 0 });
    const statuses = outcomeWrites("j-1").map((w) => w.set.status);
    expect(statuses).toEqual(["succeeded", "succeeded"]);
  });

  it("goes on to the next job when a job's bookkeeping write throws", async () => {
    // The first job is of a kind nobody handles, and putting it back fails.
    claimable(job({ id: "j-1", kind: "unknown.kind" }), job({ id: "j-2" }));
    mocks.updateWhere.mockImplementation((cond: Cond) => {
      const fields = mocks.updateSet.mock.lastCall![0] as { status?: string };
      if (idOf(cond) === "j-1" && fields.status === "pending") {
        return Object.assign(Promise.reject(new Error("connection lost")), {
          returning: vi.fn(),
        });
      }
      return updateResult(cond);
    });
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await drain({ "credits.cleanup": handler });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]![0]).toMatchObject({ id: "j-2" });
    expect(result).toMatchObject({ claimed: 2, succeeded: 1 });
  });

  it("reports an empty batch without touching handlers", async () => {
    mocks.claimed.mockResolvedValue([]);
    const handler = vi.fn();

    const result = await drain({ "credits.cleanup": handler });

    expect(handler).not.toHaveBeenCalled();
    expect(result).toEqual({
      claimed: 0,
      succeeded: 0,
      failed: 0,
      unhandled: [],
      deferred: 0,
    });
  });
});
