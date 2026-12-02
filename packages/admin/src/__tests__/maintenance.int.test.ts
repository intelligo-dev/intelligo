/**
 * The maintenance heartbeat, against a real database: a run is recorded
 * under its name, a failing run keeps the time of the last good one,
 * and the health check reads a scheduler that stopped as down.
 *
 * Runs against a real database when TEST_PG_URL is set. DATABASE_URL
 * must point at the same database.
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Client } from "pg";

vi.mock("server-only", () => ({}));

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

const NAME = `maintenance-it-${Date.now()}`;
const MINUTE = 60_000;

d("the maintenance heartbeat (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  let api: typeof import("../maintenance");

  const row = async () =>
    (
      await client.query(
        `SELECT ok, last_run_at, last_ok_at, summary FROM maintenance_runs WHERE name = $1`,
        [NAME]
      )
    ).rows[0];
  /** Moves the recorded run into the past, as if no run followed it. */
  const age = (minutes: number) =>
    client.query(
      `UPDATE maintenance_runs
          SET last_run_at = last_run_at - make_interval(mins => $2),
              last_ok_at = last_ok_at - make_interval(mins => $2)
        WHERE name = $1`,
      [NAME, minutes]
    );

  beforeAll(async () => {
    await client.connect();
    api = await import("../maintenance");
  });
  beforeEach(async () => {
    await client.query(`DELETE FROM maintenance_runs WHERE name = $1`, [NAME]);
  });
  afterAll(async () => {
    await client.query(`DELETE FROM maintenance_runs WHERE name = $1`, [NAME]);
    await client.end();
  });

  it("has nothing to say of a route that has never recorded a run", async () => {
    const health = await api.checkMaintenance({ name: NAME });

    expect(health.status).toBe("unconfigured");
    expect(health.detail).toMatch(/no run/i);
  });

  it("records a run, and reads a recent good one as ok", async () => {
    await api.recordMaintenanceRun(NAME, { ok: true, summary: { pruned: 3 } });

    expect(await row()).toMatchObject({ ok: true, summary: { pruned: 3 } });
    expect((await row()).last_ok_at).not.toBeNull();
    expect((await api.checkMaintenance({ name: NAME })).status).toBe("ok");
  });

  it("keeps one row per route, the latest run", async () => {
    await api.recordMaintenanceRun(NAME, { ok: true, summary: { run: 1 } });
    await api.recordMaintenanceRun(NAME, { ok: true, summary: { run: 2 } });

    const { rows } = await client.query(
      `SELECT summary FROM maintenance_runs WHERE name = $1`,
      [NAME]
    );
    expect(rows).toEqual([{ summary: { run: 2 } }]);
  });

  it("reads a run that finished with errors as degraded, and remembers the last good one", async () => {
    await api.recordMaintenanceRun(NAME, { ok: true });
    await age(10);
    const good = (await row()).last_ok_at as Date;

    await api.recordMaintenanceRun(NAME, {
      ok: false,
      summary: { errors: ["pruneJobs: connection reset"] },
    });

    expect(await row()).toMatchObject({ ok: false });
    expect(((await row()).last_ok_at as Date).getTime()).toBe(good.getTime());
    const health = await api.checkMaintenance({ name: NAME });
    expect(health.status).toBe("degraded");
    expect(health.detail).toContain("pruneJobs: connection reset");
  });

  it("reads a scheduler that stopped as down, and says how long ago and what was expected", async () => {
    await api.recordMaintenanceRun(NAME, { ok: true });
    await age(16);

    // Expected every five minutes; three missed runs is not a late one.
    const health = await api.checkMaintenance({
      name: NAME,
      everyMs: 5 * MINUTE,
    });

    expect(health.status).toBe("down");
    expect(health.detail).toMatch(/16 minutes ago/);
    expect(health.detail).toMatch(/every 5 minutes/);
    expect(health.metrics).toMatchObject({ minutesSinceLastRun: 16 });
  });

  it("holds a daily schedule to a day, not to five minutes", async () => {
    await api.recordMaintenanceRun(NAME, { ok: true });
    await age(16 * 60);

    expect(
      (await api.checkMaintenance({ name: NAME, everyMs: 24 * 60 * MINUTE }))
        .status
    ).toBe("ok");
  });
});
