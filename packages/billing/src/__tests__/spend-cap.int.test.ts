/**
 * The deployment's spend cap against a real database: holds across
 * workspaces count against one cap, a refusal names when it lifts, a
 * settlement records what the provider was paid, and concurrent
 * admissions in different workspaces never cross the cap.
 *
 * Other suites share the database, so every cap here is set relative to
 * what is already spent and held when the test starts, and the plan's
 * allowance is in whatever currency the deployment row holds.
 *
 * Runs only when TEST_PG_URL is set. DATABASE_URL must point at the
 * same database.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

d("deployment spend cap (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const suffix = Date.now();
  const workspaces = [`cap-ws-a-${suffix}`, `cap-ws-b-${suffix}`];
  const userId = `cap-user-${suffix}`;
  const product = `cap-it-${suffix}`;
  const MODEL = "test/cap-model";

  let quota: typeof import("../quota");
  let cap: typeof import("../spend-cap");
  let seq = 0;
  const requestId = () => `cap-req-${suffix}-${(seq += 1)}`;

  /** One worst-case hold on MODEL: 1,000 in and 1,000 out at $1/M. */
  const HOLD = 2_000;

  /** Already spent and held, in USD micros, before a test sets its cap. */
  async function baseline(): Promise<{ total: number; today: number }> {
    const summary = await cap.getSpendSummary();
    return {
      total: summary.total.amount + summary.held.amount,
      today: summary.today.amount + summary.held.amount,
    };
  }

  const reserve = (workspaceId = workspaces[0]!) =>
    quota.reserveQuota(workspaceId, {
      modelId: MODEL,
      workload: { inputTokens: 1_000 },
      requestId: requestId(),
    });

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Cap IT', $2, true, now(), now())`,
      [userId, `cap-it-${suffix}@example.test`]
    );
    for (const id of workspaces) {
      await client.query(
        `INSERT INTO organization (id, name, slug, created_at, updated_at)
         VALUES ($1, 'Cap IT WS', $1, now(), now())`,
        [id]
      );
    }

    const { ensureBillingSettingsRow, getBillingSettings } =
      await import("../billing-settings");
    await ensureBillingSettingsRow();
    const { currency } = await getBillingSettings();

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
        // Far more than any test spends: the workspace never refuses.
        monthlyAllowance: money(1_000_000_000_000, currency),
        limits: {},
        features: [],
      },
    });

    const { registerModels } = await import("@intelligo-dev/executions");
    registerModels([
      {
        id: MODEL,
        provider: "test",
        model: "cap-model",
        displayName: "Cap model",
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
        WHERE workspace_id = ANY($1) AND status = 'active'`,
      [workspaces]
    );
  });

  afterAll(async () => {
    for (const table of [
      "usage_records",
      "monthly_usage",
      "credit_reservations",
    ]) {
      await client
        .query(`DELETE FROM ${table} WHERE workspace_id = ANY($1)`, [
          workspaces,
        ])
        .catch(() => {});
    }
    await client.query(`DELETE FROM organization WHERE id = ANY($1)`, [
      workspaces,
    ]);
    await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await client.end();
  });

  it("holds the provider's worst case on the reservation, with or without a cap", async () => {
    const admitted = await reserve();
    expect(admitted.allowed).toBe(true);
    const { rows } = await client.query<{ provider_estimate_micros: string }>(
      `SELECT provider_estimate_micros FROM credit_reservations WHERE request_id = $1`,
      [admitted.allowed ? admitted.reservedRequestId : ""]
    );
    expect(Number(rows[0]?.provider_estimate_micros)).toBe(HOLD);
  });

  it("refuses the run that would cross the daily cap, across workspaces, until midnight UTC", async () => {
    const { today } = await baseline();
    cap.registerSpendCap({ dailyUsd: (today + 2 * HOLD + HOLD / 2) / 1e6 });

    expect((await reserve(workspaces[0])).allowed).toBe(true);
    expect((await reserve(workspaces[1])).allowed).toBe(true);
    const refused = await reserve(workspaces[0]);

    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    const midnight = cap.nextUtcDay(new Date());
    expect(refused.retryAt?.toISOString()).toBe(midnight.toISOString());
    // An estimate says the same, so a page can open blocked.
    expect(
      (await quota.estimateQuota(workspaces[1]!, { modelId: MODEL })).code
    ).toBe("spend_cap_reached");
  });

  it("refuses on the total cap without a time to retry", async () => {
    const { total } = await baseline();
    cap.registerSpendCap({ totalUsd: (total + HOLD / 2) / 1e6 });
    const refused = await reserve();
    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    expect(refused.retryAt).toBeUndefined();
  });

  it("holds each extended step against the cap, and refuses the step that would cross it", async () => {
    const { today } = await baseline();
    cap.registerSpendCap({ dailyUsd: (today + 2 * HOLD + HOLD / 2) / 1e6 });

    const admitted = await reserve();
    expect(admitted.allowed).toBe(true);
    const id = admitted.allowed ? admitted.reservedRequestId! : "";
    const step = () =>
      quota.extendReservation(workspaces[0]!, {
        modelId: MODEL,
        workload: { inputTokens: 1_000 },
        requestId: id,
      });
    const held = async () => {
      const { rows } = await client.query<{
        provider_estimate_micros: string;
      }>(
        `SELECT provider_estimate_micros FROM credit_reservations WHERE request_id = $1`,
        [id]
      );
      return Number(rows[0]?.provider_estimate_micros);
    };

    expect((await step()).allowed).toBe(true);
    expect(await held()).toBe(2 * HOLD);

    const refused = await step();
    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    expect(refused.retryAt?.toISOString()).toBe(
      cap.nextUtcDay(new Date()).toISOString()
    );
    // A refused step holds nothing more.
    expect(await held()).toBe(2 * HOLD);
    // Another workspace is refused by the same held steps.
    expect((await reserve(workspaces[1])).code).toBe("spend_cap_reached");
  });

  it("records a settled charge's provider cost for the day", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const before = await cap.getSpendSummary();
    const admitted = await reserve();
    if (!admitted.allowed) throw new Error("expected admission");

    await quota.recordTokenUsage({
      workspaceId: workspaces[0]!,
      userId,
      model: MODEL,
      agent: "chat.message",
      inputTokens: 300,
      outputTokens: 200,
      totalTokens: 500,
      usingTrialCredits: false,
      requestId: admitted.reservedRequestId,
    });

    const after = await cap.getSpendSummary();
    // $1/M either way: a micro a token.
    expect(after.today.amount - before.today.amount).toBe(500);
    expect(after.total.amount - before.total.amount).toBe(500);
    expect(after.days[0]?.day).toBe(cap.utcDay(new Date()));
  });

  it("holds and records a fixed price at the provider cost it names", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const { getBillingSettings } = await import("../billing-settings");
    const { currency } = await getBillingSettings();
    const id = requestId();
    const price = money(10_000, currency);
    const providerCost = money(7_000, "USD");

    const admitted = await quota.reserveQuota(workspaces[0]!, {
      amount: price,
      providerCost,
      requestId: id,
    });
    expect(admitted.allowed).toBe(true);
    const held = await client.query<{ provider_estimate_micros: string }>(
      `SELECT provider_estimate_micros FROM credit_reservations WHERE request_id = $1`,
      [id]
    );
    expect(Number(held.rows[0]?.provider_estimate_micros)).toBe(7_000);

    const before = await cap.getSpendSummary();
    await quota.recordFixedCharge({
      workspaceId: workspaces[0]!,
      userId,
      capability: "product.search",
      requestId: id,
      amount: price,
      model: MODEL,
      inputTokens: 100,
      outputTokens: 100,
      providerCost,
    });
    const recorded = await client.query<{ provider_cost_micros: string }>(
      `SELECT provider_cost_micros FROM usage_records WHERE request_id = $1`,
      [id]
    );
    // The fee, not the 200 tokens' 200 micros.
    expect(Number(recorded.rows[0]?.provider_cost_micros)).toBe(7_000);
    expect(
      (await cap.getSpendSummary()).today.amount - before.today.amount
    ).toBe(7_000);
  });

  it("never lets concurrent admissions in different workspaces cross the cap", async () => {
    const { today } = await baseline();
    cap.registerSpendCap({ dailyUsd: (today + 3 * HOLD + HOLD / 2) / 1e6 });
    const decisions = await Promise.all(
      Array.from({ length: 8 }, (_, i) => reserve(workspaces[i % 2]))
    );
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(3);
  });

  /** Settles `requestId` at the whole hold: 1,000 in and 1,000 out. */
  const settle = (requestId: string, workspaceId = workspaces[0]!) =>
    quota.recordTokenUsage({
      workspaceId,
      userId,
      model: MODEL,
      agent: "chat.message",
      inputTokens: 1_000,
      outputTokens: 1_000,
      totalTokens: 2_000,
      usingTrialCredits: false,
      requestId,
    });

  it("moves a run from held to spent when it settles, and counts a replay once", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const before = await cap.getSpendSummary();
    const admitted = await reserve();
    if (!admitted.allowed) throw new Error("expected admission");
    const id = admitted.reservedRequestId!;
    expect((await cap.getSpendSummary()).held.amount - before.held.amount).toBe(
      HOLD
    );

    await settle(id);
    const settled = await cap.getSpendSummary();
    expect(settled.held.amount).toBe(before.held.amount);
    expect(settled.today.amount - before.today.amount).toBe(HOLD);

    // The same request settled again is the first charge, not a second.
    const replay = await settle(id);
    expect(replay.replayed).toBe(true);
    expect((await cap.getSpendSummary()).today.amount).toBe(
      settled.today.amount
    );
  });

  it("stops counting a hold that is released or has expired", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const before = await cap.getSpendSummary();

    const released = await reserve();
    if (!released.allowed) throw new Error("expected admission");
    await quota.releaseReservation(released.reservedRequestId!, workspaces[0]!);
    expect((await cap.getSpendSummary()).held.amount).toBe(before.held.amount);

    const expired = await reserve();
    if (!expired.allowed) throw new Error("expected admission");
    await client.query(
      `UPDATE credit_reservations SET expires_at = now() - interval '1 minute'
        WHERE request_id = $1`,
      [expired.reservedRequestId]
    );
    const after = await cap.getSpendSummary();
    expect(after.held.amount).toBe(before.held.amount);
    expect(after.today.amount).toBe(before.today.amount);
  });

  it("keeps counting the hold of a run that says it is still alive", async () => {
    cap.registerSpendCap({ dailyUsd: 1_000 });
    const before = await cap.getSpendSummary();
    const held = await reserve();
    if (!held.allowed) throw new Error("expected admission");
    // Nine minutes in: a minute from lapsing.
    await client.query(
      `UPDATE credit_reservations SET expires_at = now() + interval '1 minute'
        WHERE request_id = $1`,
      [held.reservedRequestId]
    );

    await quota.renewReservation(held.reservedRequestId!, workspaces[0]!);

    const { rows } = await client.query(
      `SELECT expires_at > now() + interval '9 minutes' AS renewed
         FROM credit_reservations WHERE request_id = $1`,
      [held.reservedRequestId]
    );
    expect(rows[0].renewed).toBe(true);
    expect((await cap.getSpendSummary()).held.amount).toBe(
      before.held.amount + HOLD
    );

    // A hold already given back is not brought back.
    await quota.releaseReservation(held.reservedRequestId!, workspaces[0]!);
    await quota.renewReservation(held.reservedRequestId!, workspaces[0]!);
    expect((await cap.getSpendSummary()).held.amount).toBe(before.held.amount);
  });

  it("keeps settled spend under the cap while runs are admitted and settled in every workspace at once", async () => {
    const RUNS = 4;
    const { today } = await baseline();
    cap.registerSpendCap({ dailyUsd: (today + RUNS * HOLD) / 1e6 });

    // Each worker admits and settles at the whole hold until refused.
    // A settlement the admission's read missed would let one more in.
    const worker = async (workspaceId: string) => {
      for (;;) {
        const admitted = await reserve(workspaceId);
        if (!admitted.allowed) return;
        await settle(admitted.reservedRequestId!, workspaceId);
      }
    };
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => worker(workspaces[i % 2]!))
    );

    const after = await cap.getSpendSummary();
    expect(after.held.amount + after.today.amount - today).toBeLessThanOrEqual(
      RUNS * HOLD
    );
    expect(after.today.amount - today).toBe(RUNS * HOLD);
  });

  it("says a run's worst case is larger than the cap itself, and names no time to retry", async () => {
    // A cap under one hold: no day ever admits this run, so "come back
    // after midnight" would be a promise the cap cannot keep.
    cap.registerSpendCap({ dailyUsd: (HOLD - 1) / 1e6 });
    const refused = await reserve();
    expect(refused).toMatchObject({
      allowed: false,
      code: "spend_cap_reached",
    });
    expect(refused.retryAt).toBeUndefined();
    expect(refused.reason).toMatch(
      /worst case .* larger than the .* daily cap/
    );

    cap.registerSpendCap({ totalUsd: (HOLD - 1) / 1e6 });
    const total = await reserve();
    expect(total.retryAt).toBeUndefined();
    expect(total.reason).toMatch(/worst case .* larger than the .* total cap/);
  });

  it("takes no part when no cap is registered", async () => {
    const decisions = await Promise.all(
      Array.from({ length: 4 }, (_, i) => reserve(workspaces[i % 2]))
    );
    expect(decisions.every((decision) => decision.allowed)).toBe(true);
  });
});
