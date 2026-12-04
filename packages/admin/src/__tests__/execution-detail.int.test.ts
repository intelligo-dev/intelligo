/**
 * One run, looked up by the id a support ticket quotes — the execution's
 * own or its request's — with the ledger row its settlement wrote.
 *
 * Every row carries this run's suffix, so the suite shares a database
 * with others.
 *
 * Runs when TEST_PG_URL is set. DATABASE_URL must point at the same
 * database.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

vi.mock("server-only", () => ({}));
// The read models check for a platform admin; this test has no request.
vi.mock("../gate", () => ({ assertPlatformAdmin: async () => {} }));

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

const run = `exd${Date.now()}`;
const WS = `ws_${run}`;
const OTHER = `ws_${run}_other`;
const both = [WS, OTHER];

d("an execution's detail (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  let getExecutionDetail: typeof import("../executions").getExecutionDetail;

  /** Each run starts a minute after the one before it. */
  let minute = 0;
  const execution = (
    id: string,
    workspaceId: string,
    fields: { status?: string; billTo?: string | null } = {}
  ) =>
    client.query(
      `INSERT INTO executions (id, workspace_id, capability, request_id, status, bill_to, started_at)
       VALUES ($1, $2, 'chat.message', $3, $4, $5, $6)`,
      [
        id,
        workspaceId,
        `req_${id}`,
        fields.status ?? "succeeded",
        fields.billTo ?? null,
        new Date(Date.UTC(2026, 0, 1, 0, (minute += 1)))
          .toISOString()
          .slice(0, 19)
          .replace("T", " "),
      ]
    );

  const usage = (
    executionId: string,
    workspaceId: string,
    fields: { type?: string; charged?: number; billTo?: string | null } = {}
  ) =>
    client.query(
      `INSERT INTO usage_records
         (id, workspace_id, type, model, input_tokens, output_tokens, total_tokens,
          provider_cost_micros, charged_micros, currency, bill_to, request_id, conversation_id)
       VALUES ($1, $2, $3, 'test/model', 300, 200, 500, 500, $4, 'MNT', $5, $6, $7)`,
      [
        `use_${executionId}_${fields.type ?? "ai_tokens"}`,
        workspaceId,
        fields.type ?? "ai_tokens",
        fields.charged ?? 8_625,
        fields.billTo ?? null,
        `req_${executionId}`,
        `conv_${run}`,
      ]
    );

  const cleanup = async () => {
    for (const table of ["usage_records", "executions"]) {
      await client.query(`DELETE FROM ${table} WHERE workspace_id = ANY($1)`, [
        both,
      ]);
    }
    await client.query(`DELETE FROM organization WHERE id = ANY($1)`, [both]);
  };

  beforeAll(async () => {
    await client.connect();
    await cleanup();
    for (const id of both) {
      await client.query(
        `INSERT INTO organization (id, name, slug, created_at, updated_at)
         VALUES ($1, 'Execution detail', $1, now(), now())`,
        [id]
      );
    }
    await execution(`e_${run}_paid`, WS);
    await usage(`e_${run}_paid`, WS);
    // A credit given under the same key is not the run's settlement.
    await usage(`e_${run}_paid`, WS, { type: "credit", charged: -100 });
    await execution(`e_${run}_free`, WS, { billTo: "platform" });
    await usage(`e_${run}_free`, WS, { charged: 0, billTo: "platform" });
    await execution(`e_${run}_running`, WS, { status: "running" });
    await execution(`e_${run}_theirs`, OTHER);

    ({ getExecutionDetail } = await import("../executions"));
  });

  afterAll(async () => {
    await cleanup();
    await client.end();
  });

  it("finds a run by its execution id, with what its settlement recorded", async () => {
    const detail = await getExecutionDetail(`e_${run}_paid`);

    expect(detail?.execution).toMatchObject({
      id: `e_${run}_paid`,
      requestId: `req_e_${run}_paid`,
      workspaceId: WS,
      status: "succeeded",
    });
    expect(detail?.workspaceName).toBe("Execution detail");
    expect(detail?.usage).toMatchObject({
      id: `use_e_${run}_paid_ai_tokens`,
      type: "ai_tokens",
      providerCost: money(500, "USD"),
      charged: money(8_625, "MNT"),
      billTo: null,
      conversationId: `conv_${run}`,
    });
  });

  it("finds the same run by its request id", async () => {
    const detail = await getExecutionDetail(`req_e_${run}_paid`);
    expect(detail?.execution.id).toBe(`e_${run}_paid`);
  });

  it("says when the platform paid", async () => {
    const detail = await getExecutionDetail(`e_${run}_free`);
    expect(detail?.execution.billTo).toBe("platform");
    expect(detail?.usage).toMatchObject({
      charged: money(0, "MNT"),
      billTo: "platform",
    });
  });

  it("has no ledger row for a run that has not settled", async () => {
    const detail = await getExecutionDetail(`e_${run}_running`);
    expect(detail?.execution.status).toBe("running");
    expect(detail?.usage).toBeNull();
  });

  it("finds nothing for an id no run has, or an empty one", async () => {
    expect(await getExecutionDetail(`e_${run}_never`)).toBeNull();
    expect(await getExecutionDetail("")).toBeNull();
    expect(await getExecutionDetail("   ")).toBeNull();
  });

  it("pages a workspace's runs, newest first, with their count", async () => {
    const { listWorkspaceExecutions, countWorkspaceExecutions } =
      await import("../executions");

    expect(await countWorkspaceExecutions(WS)).toBe(3);
    const first = await listWorkspaceExecutions(WS, 2);
    const second = await listWorkspaceExecutions(WS, 2, 2);
    expect(first.map((e) => e.id)).toEqual([
      `e_${run}_running`,
      `e_${run}_free`,
    ]);
    expect(second.map((e) => e.id)).toEqual([`e_${run}_paid`]);
    expect(await countWorkspaceExecutions(OTHER)).toBe(1);
  });

  it("keeps to the workspace it is asked about", async () => {
    expect(
      await getExecutionDetail(`e_${run}_theirs`, { workspaceId: WS })
    ).toBeNull();
    expect(
      await getExecutionDetail(`req_e_${run}_theirs`, { workspaceId: WS })
    ).toBeNull();
    expect(
      (await getExecutionDetail(`e_${run}_theirs`, { workspaceId: OTHER }))
        ?.execution.id
    ).toBe(`e_${run}_theirs`);
  });
});
