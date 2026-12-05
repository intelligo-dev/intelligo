/**
 * Integration test for the execution lifecycle against a real database.
 *
 * Every other test of this package mocks `@intelligo-dev/core/db`,
 * `@intelligo-dev/audit`, and drizzle, so they verify the control flow and
 * nothing about the SQL. The correctness of this package rests on a
 * compare-and-swap — `UPDATE ... WHERE status = 'running'` — whose
 * whole point is what the database does with concurrent writers. A
 * mock returning `[{id}]` proves nothing about it.
 *
 * Runs only when TEST_PG_URL is set (CI's e2e job points it at the
 * replayed database).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

import { createExecutions } from "../lifecycle";
import { getExecutionByRequestId, findStaleExecutions } from "../queries";

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

d("execution lifecycle (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const suffix = Date.now();
  const workspaceId = `exec-it-ws-${suffix}`;
  const userId = `exec-it-user-${suffix}`;

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Exec IT', $2, true, now(), now())`,
      [userId, `exec-it-${suffix}@example.test`]
    );
    await client.query(
      `INSERT INTO organization (id, name, slug, created_at, updated_at)
       VALUES ($1, 'Exec IT WS', $2, now(), now())`,
      [workspaceId, `exec-it-${suffix}`]
    );
  });

  afterAll(async () => {
    await client.query(`DELETE FROM executions WHERE workspace_id = $1`, [
      workspaceId,
    ]);
    // audit_events is append-only; deleting the workspace
    // below nulls its rows' workspace_id instead.
    await client.query(`DELETE FROM organization WHERE id = $1`, [workspaceId]);
    await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await client.end();
  });

  async function auditActions(resourceId: string): Promise<string[]> {
    const { rows } = await client.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY created_at`,
      [resourceId]
    );
    return rows.map((r) => r.action);
  }

  it("records a full begin → complete cycle with usage and an audit event", async () => {
    const settled: unknown[] = [];
    const executions = createExecutions({
      settleUsage: async (s) => {
        settled.push(s);
        return { charged: money(42, "MNT") };
      },
    });

    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.capability",
      model: "test/model",
    });
    await run.complete({ usage: { inputTokens: 10, outputTokens: 20 } });

    const row = await getExecutionByRequestId(run.requestId);
    expect(row).toMatchObject({
      workspaceId,
      userId,
      capability: "test.capability",
      status: "succeeded",
      totalTokens: 30,
      chargedMicros: 42,
      currency: "MNT",
    });
    expect(row!.finishedAt).toBeTruthy();
    expect(settled).toHaveLength(1);
    expect(await auditActions(run.id)).toEqual(["execution.completed"]);
  });

  it("records a refusal without running anything", async () => {
    const executions = createExecutions({
      checkEntitlement: async () => ({
        allowed: false,
        reason: "Out of credits",
        estimated: money(1500, "MNT"),
      }),
    });

    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.refused",
    });

    expect(run.allowed).toBe(false);
    const row = await getExecutionByRequestId(run.requestId);
    expect(row).toMatchObject({
      status: "refused",
      refusalReason: "Out of credits",
      reservedMicros: 1500,
    });
    expect(await auditActions(run.id)).toEqual(["execution.refused"]);
  });

  it("releases the hold and records the error on failure", async () => {
    const released: string[] = [];
    const executions = createExecutions({
      releaseHold: async ({ requestId }) => {
        released.push(requestId);
      },
    });

    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.failed",
    });
    await run.fail({ error: new Error("provider exploded") });

    const row = await getExecutionByRequestId(run.requestId);
    expect(row).toMatchObject({
      status: "failed",
      errorMessage: "provider exploded",
    });
    expect(released).toEqual([run.requestId]);
    expect(await auditActions(run.id)).toEqual(["execution.failed"]);
  });

  it("records usage that arrives after the run failed instead of losing it silently", async () => {
    const settled: string[] = [];
    const executions = createExecutions({
      settleUsage: async ({ requestId }) => {
        settled.push(requestId);
        return {};
      },
    });
    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.late",
    });
    await run.fail({ error: new Error("abandoned") });

    await run.complete({ usage: { inputTokens: 30, outputTokens: 5 } });

    expect(settled).toEqual([]);
    expect(await auditActions(run.id)).toEqual([
      "execution.failed",
      "execution.usage_after_failure",
    ]);
  });

  it("records what a run spent after the sweep settled it at less", async () => {
    const settled: number[] = [];
    const executions = createExecutions({
      settleUsage: async ({ totalTokens }) => {
        settled.push(totalTokens);
        return {};
      },
    });
    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.long",
    });
    // The run is still going: it has recorded two steps' worth.
    await run.progress!({ usage: { inputTokens: 100, outputTokens: 20 } });
    // The sweep takes it for dead and settles what the row holds.
    await executions.reconcile(run.id, { abandonRunningAfterMs: 0 });

    // The run then finishes, having spent more than was settled.
    await run.complete({ usage: { inputTokens: 400, outputTokens: 90 } });

    expect(settled).toEqual([120]);
    const actions = await auditActions(run.id);
    expect(actions[actions.length - 1]).toBe("execution.usage_after_reconcile");
    const { rows } = await client.query<{ metadata: Record<string, number> }>(
      `SELECT metadata FROM audit_events
        WHERE resource_id = $1 AND action = 'execution.usage_after_reconcile'`,
      [run.id]
    );
    expect(rows[0]!.metadata).toMatchObject({
      settledTokens: 120,
      reportedTokens: 490,
      unchargedTokens: 370,
    });
  });

  it("says nothing when a second complete reports what was already settled", async () => {
    const executions = createExecutions({ settleUsage: async () => ({}) });
    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.twice",
    });
    await run.complete({ usage: { inputTokens: 10, outputTokens: 2 } });
    await run.complete({ usage: { inputTokens: 10, outputTokens: 2 } });

    expect(await auditActions(run.id)).not.toContain(
      "execution.usage_after_reconcile"
    );
  });

  it("charges exactly once when two completes race — the real CAS, not a mock", async () => {
    let charges = 0;
    const executions = createExecutions({
      settleUsage: async () => {
        charges += 1;
        return { charged: money(7, "MNT") };
      },
    });

    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.race",
    });

    await Promise.all([
      run.complete({ usage: { totalTokens: 5 } }),
      run.complete({ usage: { totalTokens: 5 } }),
    ]);

    expect(charges).toBe(1);
    expect((await getExecutionByRequestId(run.requestId))!.status).toBe(
      "succeeded"
    );
  });

  it("leaves a settlement failure visible to the stale sweep", async () => {
    const executions = createExecutions({
      settleUsage: async () => {
        throw new Error("ledger unavailable");
      },
    });

    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.unsettled",
    });
    await expect(run.complete({ usage: { totalTokens: 5 } })).rejects.toThrow(
      "ledger unavailable"
    );

    // Not succeeded — unrecorded usage must never look like a free turn.
    const row = await getExecutionByRequestId(run.requestId);
    expect(row!.status).toBe("settling");

    const stale = await findStaleExecutions(new Date(Date.now() + 60_000));
    expect(stale.map((e) => e.requestId)).toContain(run.requestId);
  });

  it("sweeps the longest-silent run first, so one that was just tried does not hold the others back", async () => {
    const executions = createExecutions();
    const tried = await executions.begin({
      workspaceId,
      userId,
      capability: "it.sweep",
    });
    const waiting = await executions.begin({
      workspaceId,
      userId,
      capability: "it.sweep",
    });
    // The older run was heard from twenty minutes ago; the newer one
    // started an hour ago and was never heard from.
    await client.query(
      `UPDATE executions SET started_at = now() - interval '2 hours',
              last_progress_at = now() - interval '20 minutes'
        WHERE request_id = $1`,
      [tried.requestId]
    );
    await client.query(
      `UPDATE executions SET started_at = now() - interval '1 hour' WHERE request_id = $1`,
      [waiting.requestId]
    );

    const stale = (await findStaleExecutions(new Date(), 1_000))
      .map((e) => e.requestId)
      .filter((id) => id === tried.requestId || id === waiting.requestId);

    expect(stale).toEqual([waiting.requestId, tried.requestId]);
  });

  it("keeps the cache counts on the row, so a run settled later is priced as it would have been", async () => {
    const settlements: Array<Record<string, unknown>> = [];
    let ledgerUp = false;
    const executions = createExecutions({
      settleUsage: async (s) => {
        if (!ledgerUp) throw new Error("ledger unavailable");
        settlements.push(s);
        return { charged: money(7, "MNT") };
      },
      // The ledger holds no charge for it: settlement is run again.
      findSettlement: async () => null,
    });
    const usage = {
      inputTokens: 1_000,
      outputTokens: 50,
      cacheReadTokens: 800,
      cacheWriteTokens: 100,
    };

    // The process dies between the claim and the charge.
    const run = await executions.begin({
      workspaceId,
      userId,
      capability: "test.cache-counts",
    });
    await expect(run.complete({ usage })).rejects.toThrow("ledger unavailable");
    const { rows } = await client.query(
      `SELECT cache_read_tokens, cache_write_tokens FROM executions WHERE id = $1`,
      [run.id]
    );
    expect(rows[0]).toEqual({
      cache_read_tokens: 800,
      cache_write_tokens: 100,
    });

    ledgerUp = true;
    await executions.reconcile(run.id);

    expect(settlements).toHaveLength(1);
    expect(settlements[0]).toMatchObject({
      inputTokens: 1_000,
      cacheReadTokens: 800,
      cacheWriteTokens: 100,
    });

    // And an abandoned run, from the counts its last step reported.
    const abandoned = await executions.begin({
      workspaceId,
      userId,
      capability: "test.cache-counts",
    });
    await abandoned.progress!({ usage });
    await executions.reconcile(abandoned.id, { abandonRunningAfterMs: 0 });

    expect(settlements[1]).toMatchObject({
      cacheReadTokens: 800,
      cacheWriteTokens: 100,
    });
  });

  it("does not take a long run that still reports progress for a dead one", async () => {
    const executions = createExecutions({
      settleUsage: async () => ({ charged: money(1, "MNT") }),
    });
    const begin = () =>
      executions.begin({ workspaceId, userId, capability: "test.long-run" });
    const backdate = (id: string, column: string) =>
      client.query(
        `UPDATE executions
            SET ${column} = (now() AT TIME ZONE 'utc') - interval '1 hour'
          WHERE id = $1`,
        [id]
      );
    const staleIds = async () =>
      (await findStaleExecutions(new Date(Date.now() - 600_000), 1000)).map(
        (row) => row.id
      );

    // Started an hour ago, heard from just now.
    const stepping = await begin();
    await backdate(stepping.id, "started_at");
    await stepping.progress!({ usage: { inputTokens: 3, outputTokens: 4 } });

    expect(await staleIds()).not.toContain(stepping.id);
    expect(
      await executions.reconcile(stepping.id, {
        abandonRunningAfterMs: 600_000,
      })
    ).toEqual({ action: "noop", status: "running" });

    // Last heard from an hour ago: it is dead, and what it used is charged.
    await backdate(stepping.id, "last_progress_at");

    expect(await staleIds()).toContain(stepping.id);
    expect(
      await executions.reconcile(stepping.id, {
        abandonRunningAfterMs: 600_000,
      })
    ).toMatchObject({ action: "settled" });
  });

  it("hands the sweep its oldest stale rows first, so a backlog drains from its far end", async () => {
    const executions = createExecutions({});
    const runs = [];
    for (let index = 0; index < 3; index++) {
      runs.push(
        await executions.begin({
          workspaceId,
          userId,
          capability: "test.backlog",
        })
      );
    }
    // Started an hour, two hours and three hours ago.
    for (const [index, run] of runs.entries()) {
      await client.query(
        `UPDATE executions
            SET started_at = (now() AT TIME ZONE 'utc') - make_interval(hours => $2)
          WHERE id = $1`,
        [run.id, index + 1]
      );
    }

    const stale = (await findStaleExecutions(new Date(), 1000)).filter(
      (row) => row.capability === "test.backlog"
    );

    expect(stale.map((row) => row.id)).toEqual([
      runs[2]!.id,
      runs[1]!.id,
      runs[0]!.id,
    ]);
  });
});
