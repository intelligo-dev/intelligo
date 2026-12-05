import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PARTNER_MODEL_ID } from "./models";

/** Against a real database; see lib/ideas/service.int.test.ts. */
const url = process.env.TEST_PG_URL;

describe.skipIf(!url)("deployment spend budget", () => {
  let budget: typeof import("./budget");
  let reset: () => Promise<void>;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.resetModules();
    const { registerModels } =
      await import("@intelligo-dev/executions/pricing");
    const { MODELS } = await import("./models");
    registerModels(MODELS);
    budget = await import("./budget");
    const { db } = await import("@intelligo-dev/core/db");
    const { spendDaily, spendHolds } = await import("./db/schema");
    reset = async () => {
      await db.delete(spendHolds);
      await db.delete(spendDaily);
    };
  });

  beforeEach(async () => {
    await reset();
    // One partner step at 16K in and 2K out: $0.0016 + $0.001.
    vi.stubEnv("SPEND_DAILY_CAP_USD", "0.006");
    vi.stubEnv("SPEND_TOTAL_CAP_USD", "1");
  });

  const run = (requestId: string) => ({
    requestId,
    model: PARTNER_MODEL_ID,
  });

  it("holds the worst case and refuses the run that would cross the day's cap", async () => {
    expect(await budget.holdSpend(run("a"))).toEqual({
      allowed: true,
      heldMicros: 2_600,
    });
    expect((await budget.holdSpend(run("b"))).allowed).toBe(true);
    expect(await budget.holdSpend(run("c"))).toEqual({
      allowed: false,
      scope: "daily",
    });
  });

  it("swaps a hold for what the run cost, once", async () => {
    await budget.holdSpend(run("a"));
    const settled = { requestId: "a", inputTokens: 1_000, outputTokens: 500 };
    await budget.settleSpend(settled);
    await budget.settleSpend(settled);
    const summary = await budget.spendSummary();
    // 1,000 × $0.10/M + 500 × $0.50/M = $0.00035.
    expect(summary.todayMicros).toBe(350);
    expect(summary.heldMicros).toBe(0);
  });

  it("frees a released hold for the next run", async () => {
    await budget.holdSpend(run("a"));
    await budget.holdSpend(run("b"));
    await budget.releaseSpend("a");
    expect((await budget.holdSpend(run("c"))).allowed).toBe(true);
  });

  it("refuses on the total cap across days", async () => {
    vi.stubEnv("SPEND_TOTAL_CAP_USD", "0.003");
    vi.stubEnv("SPEND_DAILY_CAP_USD", "1");
    await budget.holdSpend(run("a"));
    expect(await budget.holdSpend(run("b"))).toEqual({
      allowed: false,
      scope: "total",
    });
  });

  it("holds a fixed-price run at its price and books exactly that", async () => {
    const ports = budget.withSpendBudget({
      checkEntitlement: async () => ({ allowed: true }),
      settleUsage: async () => undefined,
      releaseHold: async () => undefined,
      findSettlement: async () => null,
      extendHold: async () => ({ allowed: true as const }),
      keepHold: async () => undefined,
    });
    const fee = (requestId: string) => ({
      workspaceId: "w",
      capability: "partner.search",
      requestId,
      price: { amount: 3_000, currency: "USD" } as never,
    });
    await budget.holdSpend(run("a"));
    expect((await ports.checkEntitlement(fee("f1"))).allowed).toBe(true);
    // 2,600 held + 3,000 held + 3,000 would cross $0.006.
    expect((await ports.checkEntitlement(fee("f2"))).code).toBe(
      budget.BUDGET_EXHAUSTED
    );
    await ports.settleUsage({
      ...fee("f1"),
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      usingTrialCredits: false,
    });
    const summary = await budget.spendSummary();
    expect(summary.todayMicros).toBe(3_000);
    expect(summary.heldMicros).toBe(2_600);
  });

  it("never lets concurrent admissions cross the cap", async () => {
    const decisions = await Promise.all(
      Array.from({ length: 10 }, (_, i) => budget.holdSpend(run(`p${i}`)))
    );
    expect(decisions.filter((d) => d.allowed)).toHaveLength(2);
  });

  it("puts the cap in front of the workspace's own allowance", async () => {
    const calls: string[] = [];
    const ports = budget.withSpendBudget({
      checkEntitlement: async () => {
        calls.push("check");
        return { allowed: false, code: "insufficient_credits" };
      },
      settleUsage: async () => undefined,
      releaseHold: async () => undefined,
      findSettlement: async () => null,
      extendHold: async () => ({ allowed: true as const }),
      keepHold: async () => undefined,
    });
    const request = {
      workspaceId: "w",
      capability: "chat.message",
      requestId: "r1",
      model: PARTNER_MODEL_ID,
    };
    expect((await ports.checkEntitlement(request)).code).toBe(
      "insufficient_credits"
    );
    // The workspace refused, so the deployment hold went back.
    expect((await budget.spendSummary()).heldMicros).toBe(0);
    vi.stubEnv("SPEND_DAILY_CAP_USD", "0");
    calls.length = 0;
    expect(
      (await ports.checkEntitlement({ ...request, requestId: "r2" })).code
    ).toBe(budget.BUDGET_EXHAUSTED);
    expect(calls).toEqual([]);
  });
});
