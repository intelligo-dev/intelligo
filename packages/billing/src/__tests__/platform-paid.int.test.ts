/**
 * Runs the platform pays for, against a real database: a workspace with
 * nothing to spend is admitted, nothing of its own is held or debited,
 * the ledger row says who paid and what the provider was paid, and the
 * deployment's spend cap still counts and refuses the run.
 *
 * Other suites share the database, so every cap here is set relative to
 * what is already spent and held when the test starts.
 *
 * Runs only when TEST_PG_URL is set. DATABASE_URL must point at the
 * same database.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

d("platform-paid runs (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const suffix = Date.now();
  const workspaceId = `platform-ws-${suffix}`;
  const userId = `platform-user-${suffix}`;
  const product = `platform-it-${suffix}`;
  const MODEL = "test/platform-model";

  let quota: typeof import("../quota");
  let cap: typeof import("../spend-cap");
  let currency: string;
  let seq = 0;
  const requestId = () => `platform-req-${suffix}-${(seq += 1)}`;

  /** One worst-case hold on MODEL: 1,000 in and 1,000 out at $1/M. */
  const HOLD = 2_000;

  const reserve = (billTo?: "workspace" | "platform", id = requestId()) =>
    quota.reserveQuota(workspaceId, {
      modelId: MODEL,
      workload: { inputTokens: 1_000 },
      requestId: id,
      billTo,
    });

  const settle = (id: string, billTo?: "workspace" | "platform") =>
    quota.recordTokenUsage({
      workspaceId,
      userId,
      model: MODEL,
      agent: "onboarding.welcome",
      inputTokens: 300,
      outputTokens: 200,
      totalTokens: 500,
      usingTrialCredits: false,
      requestId: id,
      billTo,
    });

  async function reservation(id: string) {
    const { rows } = await client.query<{
      estimated_micros: string;
      provider_estimate_micros: string;
      status: string;
    }>(
      `SELECT estimated_micros, provider_estimate_micros, status
         FROM credit_reservations WHERE request_id = $1`,
      [id]
    );
    return rows[0]
      ? {
          estimated: Number(rows[0].estimated_micros),
          provider: Number(rows[0].provider_estimate_micros),
          status: rows[0].status,
        }
      : null;
  }

  async function pools() {
    const usage = await client.query<{
      allowance_used_micros: string;
      tokens_used: string;
      request_count: string;
    }>(
      `SELECT allowance_used_micros, tokens_used, request_count
         FROM monthly_usage WHERE workspace_id = $1`,
      [workspaceId]
    );
    const balance = await client.query<{ balance_micros: string }>(
      `SELECT balance_micros FROM credit_balances WHERE workspace_id = $1`,
      [workspaceId]
    );
    return {
      allowanceUsed: Number(usage.rows[0]?.allowance_used_micros ?? 0),
      tokensUsed: Number(usage.rows[0]?.tokens_used ?? 0),
      requestCount: Number(usage.rows[0]?.request_count ?? 0),
      balance: Number(balance.rows[0]?.balance_micros ?? 0),
    };
  }

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Platform IT', $2, true, now(), now())`,
      [userId, `platform-it-${suffix}@example.test`]
    );
    await client.query(
      `INSERT INTO organization (id, name, slug, created_at, updated_at)
       VALUES ($1, 'Platform IT WS', $1, now(), now())`,
      [workspaceId]
    );

    const { ensureBillingSettingsRow, getBillingSettings } =
      await import("../billing-settings");
    await ensureBillingSettingsRow();
    ({ currency } = await getBillingSettings());

    const { setDefaultProductSlug, registerProductPlans } =
      await import("../plans");
    setDefaultProductSlug(product);
    registerProductPlans(product, {
      free: {
        name: "Free",
        slug: "free",
        description: "",
        priceOneTime: 0,
        targetAudience: "",
        aiModelLabel: "",
        // Nothing to spend: every run the workspace pays for is refused.
        monthlyAllowance: money(0, currency),
        limits: {},
        features: [],
      },
    });

    const { registerModels } = await import("@intelligo-dev/executions");
    registerModels([
      {
        id: MODEL,
        provider: "test",
        model: "platform-model",
        displayName: "Platform model",
        costPerMInputTokens: 1,
        costPerMOutputTokens: 1,
        maxOutputTokens: 1_000,
        capabilities: {
          thinking: false,
          toolCall: false,
          vision: false,
          webSearch: false,
          codeExec: false,
        },
      },
    ]);

    quota = await import("../quota");
    cap = await import("../spend-cap");
  });

  afterEach(async () => {
    cap.clearSpendCap();
    await client.query(
      `UPDATE credit_reservations SET status = 'settled'
        WHERE workspace_id = $1 AND status = 'active'`,
      [workspaceId]
    );
  });

  afterAll(async () => {
    for (const table of [
      "usage_records",
      "monthly_usage",
      "credit_reservations",
      "credit_balances",
    ]) {
      await client
        .query(`DELETE FROM ${table} WHERE workspace_id = $1`, [workspaceId])
        .catch(() => {});
    }
    await client.query(`DELETE FROM organization WHERE id = $1`, [workspaceId]);
    await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await client.end();
  });

  it("refuses the workspace's own run and admits the same run on the platform", async () => {
    expect((await reserve()).allowed).toBe(false);
    expect((await reserve("workspace")).allowed).toBe(false);

    const id = requestId();
    const admitted = await reserve("platform", id);

    expect(admitted).toMatchObject({
      allowed: true,
      reservedRequestId: id,
      usingTrialCredits: false,
      estimated: money(0, currency),
    });
    // Nothing of the workspace's is held; the provider's worst case is.
    expect(await reservation(id)).toEqual({
      estimated: 0,
      provider: HOLD,
      status: "active",
    });
  });

  it("refuses a platform run on a model with no registered price", async () => {
    const refused = await quota.reserveQuota(workspaceId, {
      modelId: "test/never-registered",
      requestId: requestId(),
      billTo: "platform",
    });
    expect(refused).toMatchObject({ allowed: false, code: "unknown_model" });
  });

  it("charges the workspace nothing and records what the provider was paid", async () => {
    const before = await pools();
    const id = requestId();
    await reserve("platform", id);

    const outcome = await settle(id, "platform");

    const zero = money(0, currency);
    expect(outcome).toEqual({
      charged: zero,
      plan: zero,
      topup: zero,
      trial: zero,
      replayed: false,
    });
    const { rows } = await client.query<{
      charged_micros: string;
      provider_cost_micros: string;
      bill_to: string | null;
      total_tokens: number;
    }>(
      `SELECT charged_micros, provider_cost_micros, bill_to, total_tokens
         FROM usage_records WHERE request_id = $1`,
      [id]
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.charged_micros)).toBe(0);
    // $1/M either way: a micro a token.
    expect(Number(rows[0]!.provider_cost_micros)).toBe(500);
    expect(rows[0]!.bill_to).toBe("platform");
    expect(rows[0]!.total_tokens).toBe(500);
    // The workspace's own period and balance are as they were.
    expect(await pools()).toEqual(before);
    expect((await reservation(id))?.status).toBe("settled");
  });

  it("settles a platform run once: a replay returns the first charge and writes nothing", async () => {
    const id = requestId();
    await reserve("platform", id);
    await settle(id, "platform");

    const replay = await settle(id, "platform");

    expect(replay.replayed).toBe(true);
    expect(replay.charged).toEqual(money(0, currency));
    const { rows } = await client.query(
      `SELECT id FROM usage_records WHERE request_id = $1`,
      [id]
    );
    expect(rows).toHaveLength(1);
    expect(await quota.findSettlementByRequestId(workspaceId, id)).toEqual({
      charged: money(0, currency),
    });
  });

  it("leaves the payer off a run the workspace pays for", async () => {
    await client.query(
      `INSERT INTO credit_balances (id, workspace_id, balance_micros, currency, updated_at)
       VALUES ($1, $2, 1000000000, $3, now())
       ON CONFLICT DO NOTHING`,
      [`platform-bal-${suffix}`, workspaceId, currency]
    );
    const id = requestId();
    expect((await reserve(undefined, id)).allowed).toBe(true);
    const outcome = await settle(id);

    expect(outcome.charged.amount).toBeGreaterThan(0);
    const { rows } = await client.query<{ bill_to: string | null }>(
      `SELECT bill_to FROM usage_records WHERE request_id = $1`,
      [id]
    );
    expect(rows[0]!.bill_to).toBeNull();
    await client.query(`DELETE FROM credit_balances WHERE workspace_id = $1`, [
      workspaceId,
    ]);
  });

  it("charges nothing for a fixed price the platform pays, and records its provider cost", async () => {
    const id = requestId();
    const providerCost = money(7_000, "USD");
    const admitted = await quota.reserveQuota(workspaceId, {
      amount: money(10_000, currency),
      providerCost,
      requestId: id,
      billTo: "platform",
    });
    expect(admitted.allowed).toBe(true);
    expect(await reservation(id)).toMatchObject({
      estimated: 0,
      provider: 7_000,
    });

    const outcome = await quota.recordFixedCharge({
      workspaceId,
      userId,
      capability: "product.search",
      requestId: id,
      amount: money(10_000, currency),
      providerCost,
      billTo: "platform",
    });

    expect(outcome.charged).toEqual(money(0, currency));
    const { rows } = await client.query<{
      charged_micros: string;
      provider_cost_micros: string;
      bill_to: string | null;
      type: string;
    }>(
      `SELECT charged_micros, provider_cost_micros, bill_to, type
         FROM usage_records WHERE request_id = $1`,
      [id]
    );
    expect(rows[0]).toMatchObject({
      bill_to: "platform",
      type: "fixed_charge",
    });
    expect(Number(rows[0]!.charged_micros)).toBe(0);
    expect(Number(rows[0]!.provider_cost_micros)).toBe(7_000);
  });

  it("holds a platform run against the spend cap and refuses the one that would cross it", async () => {
    const summary = await cap.getSpendSummary();
    const today = summary.today.amount + summary.held.amount;
    cap.registerSpendCap({ dailyUsd: (today + HOLD + HOLD / 2) / 1e6 });

    expect((await reserve("platform")).allowed).toBe(true);
    const refused = await reserve("platform");

    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    expect(refused.retryAt?.toISOString()).toBe(
      cap.nextUtcDay(new Date()).toISOString()
    );
  });

  it("counts a settled platform run in the day's spend", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const before = await cap.getSpendSummary();
    const id = requestId();
    await reserve("platform", id);

    await settle(id, "platform");

    const after = await cap.getSpendSummary();
    expect(after.today.amount - before.today.amount).toBe(500);
    expect(after.held.amount).toBe(before.held.amount);
  });

  it("grows a platform run's hold by the provider's worst case alone", async () => {
    const id = requestId();
    await reserve("platform", id);

    const extension = await quota.extendReservation(workspaceId, {
      modelId: MODEL,
      workload: { inputTokens: 1_000 },
      requestId: id,
      billTo: "platform",
    });

    expect(extension).toMatchObject({
      allowed: true,
      usingTrialCredits: false,
      estimated: money(0, currency),
    });
    expect(await reservation(id)).toMatchObject({
      estimated: 0,
      provider: 2 * HOLD,
    });
  });

  it("refuses a platform step that would cross the spend cap", async () => {
    const summary = await cap.getSpendSummary();
    const today = summary.today.amount + summary.held.amount;
    cap.registerSpendCap({ dailyUsd: (today + HOLD + HOLD / 2) / 1e6 });
    const id = requestId();
    await reserve("platform", id);

    const refused = await quota.extendReservation(workspaceId, {
      modelId: MODEL,
      workload: { inputTokens: 1_000 },
      requestId: id,
      billTo: "platform",
    });

    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    expect((await reservation(id))?.provider).toBe(HOLD);
  });
});
