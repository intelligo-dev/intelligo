/**
 * A probe that throws must not take the page down, an overdue job backlog
 * reads as `down` rather than `degraded` (no worker is running), and
 * unsettled executions are visible because they are held credit.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  assertPlatformAdmin: vi.fn(),
  execute: vi.fn(),
  counts: [] as number[],
}));

// Each `db.select().from().where()` resolves to the next queued count.
vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    execute: mocks.execute,
    select: () => ({
      from: () => ({
        where: async () => [{ n: mocks.counts.shift() ?? 0 }],
      }),
    }),
  },
}));

vi.mock("@intelligo-dev/executions", () => ({
  executions: { status: "status", startedAt: "startedAt" },
}));

vi.mock("@intelligo-dev/jobs", () => ({
  jobs: {
    status: "status",
    runAt: "runAt",
    startedAt: "startedAt",
    finishedAt: "finishedAt",
    createdAt: "createdAt",
  },
}));

vi.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  or: (...a: unknown[]) => ({ or: a }),
  eq: (...a: unknown[]) => ({ eq: a }),
  gte: (...a: unknown[]) => ({ gte: a }),
  inArray: (...a: unknown[]) => ({ inArray: a }),
  lt: (...a: unknown[]) => ({ lt: a }),
  sql: Object.assign((..._a: unknown[]) => ({ sql: true }), {
    raw: () => ({ sql: true }),
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("./gate", () => ({ assertPlatformAdmin: mocks.assertPlatformAdmin }));

import {
  clearIntegrationProbes,
  getIntegrationHealth,
  registerIntegrationProbe,
  runIntegrationProbes,
} from "./health";

/** Queue counts in the order the checks consume them. */
function queueCounts({
  jobsPending = 0,
  jobsOverdue = 0,
  jobsFailed = 0,
  unsettled = 0,
}: {
  jobsPending?: number;
  jobsOverdue?: number;
  jobsFailed?: number;
  unsettled?: number;
} = {}) {
  mocks.counts = [jobsPending, jobsOverdue, jobsFailed, unsettled];
}

function find(
  rows: Awaited<ReturnType<typeof getIntegrationHealth>>,
  key: string
) {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Error(`no health row for ${key}`);
  return row;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearIntegrationProbes();
  mocks.assertPlatformAdmin.mockResolvedValue(undefined);
  mocks.execute.mockResolvedValue(undefined);
  vi.unstubAllEnvs();
  queueCounts();
});

describe("getIntegrationHealth", () => {
  it("refuses a caller who is not a platform admin, before any check runs", async () => {
    mocks.assertPlatformAdmin.mockRejectedValue(new Error("forbidden"));
    const probe = vi.fn();
    registerIntegrationProbe({ key: "stripe", label: "Stripe", check: probe });

    await expect(getIntegrationHealth()).rejects.toThrow("forbidden");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it("reports the built-in integrations", async () => {
    const rows = await getIntegrationHealth();

    // Payment, mail and model providers are the product's, registered by
    // its composition root; admin may not import billing.
    expect(rows.map((r) => r.key).sort()).toEqual([
      "composition",
      "database",
      "jobs",
      "maintenance",
      "settlement",
    ]);
  });

  it("says what the composition root bound, by key and count and nothing else", async () => {
    const { createRegistry, createRegistryRef } =
      await import("@intelligo-dev/core/registry");
    const run = crypto.randomUUID();
    createRegistry<string>(`test/${run}-plans`).set("pro", "plan-secret-name");
    createRegistryRef<unknown>(`test/${run}-sink`, null);

    const row = (await runIntegrationProbes()).find(
      (r) => r.key === "composition"
    )!;

    expect(row.status).toBe("ok");
    expect(row.detail).toContain(`test/${run}-plans (1)`);
    // What nothing was bound to is named too, so a seam left empty shows.
    expect(row.detail).toContain(`test/${run}-sink`);
    expect(row.detail).not.toContain("plan-secret-name");
    expect(row.metrics).toMatchObject({
      bound: expect.any(Number),
      empty: expect.any(Number),
    });
    expect(Number(row.metrics!.bound)).toBeGreaterThan(0);
    expect(Number(row.metrics!.empty)).toBeGreaterThan(0);
  });

  it("does not raise an alarm over a maintenance route that has never recorded a run", async () => {
    // An app whose route predates the heartbeat is not broken by upgrading.
    const row = find(await getIntegrationHealth(), "maintenance");

    expect(row.status).toBe("unconfigured");
  });

  it("reads a healthy database round-trip as ok", async () => {
    const rows = await getIntegrationHealth();

    expect(find(rows, "database").status).toBe("ok");
  });

  it.each([
    ["node-postgres", { rows: [{ tz: "Asia/Ulaanbaatar" }] }],
    [
      "a driver that answers with the rows themselves",
      [{ tz: "Europe/Berlin" }],
    ],
  ])(
    "reports a database that keeps time off UTC as down, with the fix (%s)",
    async (_driver, answer) => {
      mocks.execute.mockResolvedValue(answer);

      const row = find(await getIntegrationHealth(), "database");

      // The schema's timestamps carry no zone: off UTC, a fresh run
      // looks stale and a pending payment never settles.
      expect(row.status).toBe("down");
      expect(row.detail).toMatch(/SET timezone TO 'UTC'/);
      expect(row.metrics).toMatchObject({
        timeZone:
          (answer as { rows?: { tz: string }[] }).rows?.[0]?.tz ??
          (answer as { tz: string }[])[0]!.tz,
      });
    }
  );

  it.each(["UTC", "Etc/UTC", "utc", "GMT"])(
    "reads a database on %s as ok",
    async (tz) => {
      mocks.execute.mockResolvedValue({ rows: [{ tz }] });
      expect(find(await getIntegrationHealth(), "database").status).toBe("ok");
    }
  );

  it("runs the same checks without the gate for a caller that has its own", async () => {
    mocks.assertPlatformAdmin.mockRejectedValue(new Error("forbidden"));
    registerIntegrationProbe({
      key: "stripe",
      label: "Stripe",
      check: async () => ({ status: "ok", detail: "reachable" }),
    });

    const rows = await runIntegrationProbes();

    expect(mocks.assertPlatformAdmin).not.toHaveBeenCalled();
    expect(rows.map((row) => row.key).sort()).toEqual([
      "composition",
      "database",
      "jobs",
      "maintenance",
      "settlement",
      "stripe",
    ]);
  });

  it("reports the database as down when the round-trip throws", async () => {
    mocks.execute.mockRejectedValue(new Error("connection refused"));

    const row = find(await getIntegrationHealth(), "database");

    expect(row.status).toBe("down");
    expect(row.detail).toContain("connection refused");
  });

  it("calls an overdue job backlog down, not degraded", async () => {
    // Jobs whose run time has passed by 15 minutes mean nothing is
    // draining the queue — worse than a large but moving backlog.
    queueCounts({ jobsPending: 40, jobsOverdue: 12 });

    const row = find(await getIntegrationHealth(), "jobs");

    expect(row.status).toBe("down");
    expect(row.detail).toContain("no worker");
    expect(row.metrics).toMatchObject({ overdue: 12 });
  });

  it("calls exhausted retries degraded when the queue is moving", async () => {
    queueCounts({ jobsPending: 3, jobsOverdue: 0, jobsFailed: 2 });

    const row = find(await getIntegrationHealth(), "jobs");

    expect(row.status).toBe("degraded");
    expect(row.metrics).toMatchObject({ failed24h: 2, overdue: 0 });
  });

  it("surfaces unsettled executions as held credit", async () => {
    queueCounts({ unsettled: 3 });

    const row = find(await getIntegrationHealth(), "settlement");

    expect(row.status).toBe("degraded");
    expect(row.detail).toContain("credit is still held");
  });

  it("includes probes registered by the product", async () => {
    registerIntegrationProbe({
      key: "stripe",
      label: "Stripe",
      check: async () => ({ status: "ok", detail: "Webhook secret set." }),
    });

    expect(find(await getIntegrationHealth(), "stripe").label).toBe("Stripe");
  });

  it("does not let one failing probe take the page down", async () => {
    registerIntegrationProbe({
      key: "email",
      label: "Email",
      check: async () => {
        throw new Error("resend unreachable");
      },
    });

    const rows = await getIntegrationHealth();

    expect(find(rows, "email").status).toBe("down");
    expect(find(rows, "database").status).toBe("ok");
  });

  it("replaces a probe re-registered under the same key", async () => {
    registerIntegrationProbe({
      key: "email",
      label: "Email",
      check: async () => ({ status: "ok", detail: "first" }),
    });
    registerIntegrationProbe({
      key: "email",
      label: "Email",
      check: async () => ({ status: "ok", detail: "second" }),
    });

    const rows = await getIntegrationHealth();

    expect(rows.filter((r) => r.key === "email")).toHaveLength(1);
    expect(find(rows, "email").detail).toBe("second");
  });
});
