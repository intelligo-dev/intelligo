/**
 * recordTokenUsage — one charge, one debit.
 *
 * Admission sums three pools (plan allowance, top-up, trial). A
 * settlement that increments the monthly counter *and* decrements a
 * balance for the same charge counts it twice, and the workspace loses
 * 2× per turn whenever two pools are non-zero. These tests pin the
 * order — allowance first, then the top-up up to its balance, then the
 * trial up to its grant — the reservation settlement, a replay that
 * charges nothing, and that the whole thing runs under the
 * per-workspace advisory lock admission uses.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getWorkspaceBilling: vi.fn(),
  getBillingSettings: vi.fn(),
  chargeFor: vi.fn(),
  checkNotificationTriggers: vi.fn(),
}));

/**
 * The rows the mocked transaction sees, and what it wrote. Micros of
 * the billing currency.
 */
const state = vi.hoisted(() => ({
  /** null = no monthly_usage row yet for this period. */
  allowanceUsedMicros: null as number | null,
  /** The period row's currency. */
  periodCurrency: "MNT",
  /** null = no active trial row. */
  trialRemainingMicros: null as number | null,
  /** null = no credit_balances row. */
  topupBalanceMicros: null as number | null,
  /** A usage_records row already written for the request. */
  settledMicros: null as number | null,
  log: [] as string[],
}));

vi.mock("./queries", () => ({
  getWorkspaceBilling: mocks.getWorkspaceBilling,
  // The plan's name, from the same fake a test steers the plan with.
  getWorkspacePlanSlug: async (...args: unknown[]) =>
    (await mocks.getWorkspaceBilling(...args))?.plan?.slug ?? "free",
}));
vi.mock("./quota-usage", () => ({
  getCurrentMonthlyUsage: vi.fn(),
  getCurrentPeriodStart: () => new Date("2026-08-01"),
  getCurrentPeriodEnd: () => new Date("2026-08-31"),
}));
vi.mock("./trial", () => ({ getActiveTrialGrant: vi.fn() }));
vi.mock("./billing-settings", () => ({
  getBillingSettings: mocks.getBillingSettings,
}));
vi.mock("./notifications", () => ({
  checkNotificationTriggers: mocks.checkNotificationTriggers,
}));
vi.mock("./quota-plan", async () => {
  const { money } = await import("@intelligo-dev/core/money");
  return {
    // free plan: a 2000₮ monthly allowance, in micros.
    getPlanMonthlyAllowance: (slug: string, currency: string) =>
      money((slug === "free" ? 2000 : 30000) * 1_000_000, currency),
    getPlanMessageLimit: () => 100,
  };
});
vi.mock("@intelligo-dev/executions/pricing", () => ({
  estimateWorstCaseCharge: vi.fn(),
  chargeFor: mocks.chargeFor,
}));
vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// Tables are identified by name so the fake transaction can answer
// each select from `state` and record each write.
vi.mock("@intelligo-dev/core/db/schema", () => {
  const table = (name: string, cols: string[]) =>
    Object.fromEntries([
      ["__name", name],
      ...cols.map((c) => [c, `${name}.${c}`]),
    ]);
  return {
    usageRecords: table("usage_records", [
      "workspaceId",
      "requestId",
      "chargedMicros",
      "currency",
    ]),
    monthlyUsage: table("monthly_usage", [
      "workspaceId",
      "periodStart",
      "tokensUsed",
      "allowanceUsedMicros",
      "requestCount",
      "currency",
    ]),
    creditBalances: table("credit_balances", [
      "workspaceId",
      "balanceMicros",
      "totalUsedMicros",
      "currency",
    ]),
    trialCredits: table("trial_credits", [
      "workspaceId",
      "status",
      "remainingMicros",
      "usedMicros",
      "creditsRemaining",
      "creditsUsed",
      "depletedAt",
      "currency",
    ]),
    creditReservations: table("credit_reservations", [
      "workspaceId",
      "requestId",
      "status",
    ]),
    subscriptions: table("subscriptions", []),
  };
});

vi.mock("@intelligo-dev/core/db", () => {
  type Table = { __name: string };
  const rowsFor = (t: Table) => {
    if (t.__name === "monthly_usage") {
      return state.allowanceUsedMicros === null
        ? []
        : [
            {
              allowanceUsedMicros: state.allowanceUsedMicros,
              currency: state.periodCurrency,
            },
          ];
    }
    if (t.__name === "trial_credits") {
      return state.trialRemainingMicros === null
        ? []
        : [{ remainingMicros: state.trialRemainingMicros }];
    }
    if (t.__name === "credit_balances") {
      return state.topupBalanceMicros === null
        ? []
        : [{ balanceMicros: state.topupBalanceMicros }];
    }
    if (t.__name === "usage_records") {
      return state.settledMicros === null
        ? []
        : [{ chargedMicros: state.settledMicros, currency: "MNT" }];
    }
    return [];
  };
  const makeTx = () => ({
    execute: vi.fn(async () => {
      state.log.push("execute");
      return [];
    }),
    insert: vi.fn((t: Table) => ({
      values: vi.fn(() => {
        state.log.push(`insert ${t.__name}`);
        const done = Promise.resolve();
        return Object.assign(done, {
          onConflictDoNothing: async () => {
            if (
              t.__name === "monthly_usage" &&
              state.allowanceUsedMicros === null
            ) {
              state.allowanceUsedMicros = 0;
            }
          },
          onConflictDoUpdate: async () => {},
        });
      }),
    })),
    select: vi.fn(() => ({
      from: vi.fn((t: Table) => ({
        where: vi.fn(() => ({
          for: vi.fn(() => ({
            limit: vi.fn(async () => rowsFor(t)),
          })),
          limit: vi.fn(async () => rowsFor(t)),
        })),
      })),
    })),
    update: vi.fn((t: Table) => ({
      set: vi.fn(() => ({
        where: vi.fn(async () => {
          state.log.push(`update ${t.__name}`);
        }),
      })),
    })),
  });
  return {
    db: {
      transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn(makeTx())
      ),
    },
  };
});

import { money, zero } from "@intelligo-dev/core/money";

import { recordTokenUsage } from "./quota";

/** 500₮, the charge every test here settles, in micros. */
const CHARGED = money(500_000_000, "MNT");
/** A share of that charge, for the pool split. */
const mnt = (amount: number) => money(amount * 1_000_000, "MNT");

const settle = (over: Partial<Parameters<typeof recordTokenUsage>[0]> = {}) =>
  recordTokenUsage({
    workspaceId: "ws",
    userId: "u",
    model: "openai/gpt-5-mini",
    agent: "chat.message",
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    requestId: "req-1",
    ...over,
  });

const updates = () => state.log.filter((l) => l.startsWith("update "));

beforeEach(() => {
  vi.clearAllMocks();
  state.allowanceUsedMicros = null;
  state.periodCurrency = "MNT";
  state.trialRemainingMicros = null;
  state.topupBalanceMicros = null;
  state.settledMicros = null;
  state.log = [];
  mocks.getWorkspaceBilling.mockResolvedValue({ plan: { slug: "free" } });
  mocks.getBillingSettings.mockResolvedValue({
    currency: "MNT",
    usdRateMicros: 3_450_000_000,
    marginBp: 40_000,
  });
  mocks.chargeFor.mockReturnValue({
    providerCost: money(50_000, "USD"),
    charged: CHARGED,
  });
  mocks.checkNotificationTriggers.mockResolvedValue(undefined);
});

describe("recordTokenUsage", () => {
  it("funds the whole charge from the plan allowance when it fits", async () => {
    const out = await settle();
    expect(out).toEqual({
      charged: CHARGED,
      plan: CHARGED,
      topup: zero("MNT"),
      trial: zero("MNT"),
      replayed: false,
    });
    expect(updates()).toEqual([
      "update monthly_usage",
      "update credit_reservations",
    ]);
  });

  it("splits a charge that straddles the end of the allowance", async () => {
    state.allowanceUsedMicros = mnt(1800).amount; // 200₮ of 2000₮ left
    state.topupBalanceMicros = mnt(300).amount;
    const out = await settle();
    expect(out).toEqual({
      charged: CHARGED,
      plan: mnt(200),
      topup: mnt(300),
      trial: zero("MNT"),
      replayed: false,
    });
    expect(updates()).toEqual([
      "update monthly_usage",
      "update credit_balances",
      "update credit_reservations",
    ]);
  });

  it("notes on the charge's row what no pool held", async () => {
    state.allowanceUsedMicros = mnt(1800).amount;
    state.topupBalanceMicros = mnt(100).amount; // 200₮ short
    await settle();
    expect(updates()).toContain("update usage_records");
  });

  it("debits only the top-up balance once the allowance is exhausted", async () => {
    state.allowanceUsedMicros = mnt(2000).amount;
    const out = await settle();
    expect(out).toEqual({
      charged: CHARGED,
      plan: zero("MNT"),
      topup: CHARGED,
      trial: zero("MNT"),
      replayed: false,
    });
    expect(updates()).toContain("update credit_balances");
    expect(updates()).not.toContain("update trial_credits");
  });

  it("funds nothing from a period row in another currency, as admission reads it", async () => {
    state.periodCurrency = "USD";
    state.allowanceUsedMicros = 5_000_000; // $5 used before the switch
    const out = await settle();
    expect(out).toEqual({
      charged: CHARGED,
      plan: zero("MNT"),
      topup: CHARGED,
      trial: zero("MNT"),
      replayed: false,
    });
    expect(updates()).toContain("update credit_balances");
  });

  it("debits the trial grant when the top-up holds nothing", async () => {
    state.allowanceUsedMicros = mnt(2000).amount;
    state.trialRemainingMicros = mnt(1000).amount;
    const out = await settle({ usingTrialCredits: true });
    expect(out).toEqual({
      charged: CHARGED,
      plan: zero("MNT"),
      topup: zero("MNT"),
      trial: CHARGED,
      replayed: false,
    });
    expect(updates()).toContain("update trial_credits");
    expect(updates()).not.toContain("update credit_balances");
  });

  it("takes the top-up before the trial, as admission counts them", async () => {
    state.allowanceUsedMicros = mnt(2000).amount;
    state.topupBalanceMicros = mnt(300).amount;
    state.trialRemainingMicros = mnt(1000).amount;
    const out = await settle();
    expect(out).toMatchObject({ topup: mnt(300), trial: mnt(200) });
  });

  it("splits across the pools when the trial covers only part of it", async () => {
    state.allowanceUsedMicros = mnt(2000).amount;
    state.trialRemainingMicros = mnt(100).amount;
    const out = await settle({ usingTrialCredits: true });
    expect(out.trial).toEqual(mnt(100));
    // Neither pool holds the other 400₮; it is recorded on the top-up.
    expect(out.topup).toEqual(mnt(400));
    expect(updates()).toContain("update credit_balances");
    expect(updates()).toContain("update trial_credits");
  });

  it("charges a request that was already settled only once", async () => {
    state.settledMicros = CHARGED.amount;
    const out = await settle();
    expect(out).toEqual({
      charged: CHARGED,
      plan: zero("MNT"),
      topup: zero("MNT"),
      trial: zero("MNT"),
      replayed: true,
    });
    expect(state.log).not.toContain("insert usage_records");
    expect(updates()).toEqual([]);
    expect(mocks.checkNotificationTriggers).not.toHaveBeenCalled();
  });

  it("never touches a balance for a charge the allowance covered", async () => {
    state.trialRemainingMicros = mnt(5000).amount;
    await settle({ usingTrialCredits: true });
    expect(updates()).not.toContain("update trial_credits");
    expect(updates()).not.toContain("update credit_balances");
  });

  it("takes the workspace advisory lock before writing anything", async () => {
    await settle();
    expect(state.log[0]).toBe("execute");
    expect(state.log.indexOf("insert usage_records")).toBeGreaterThan(0);
  });

  it("settles the reservation only when a requestId is known", async () => {
    await settle({ requestId: undefined, metadata: {} });
    expect(updates()).not.toContain("update credit_reservations");
    state.log = [];
    await settle({
      requestId: undefined,
      metadata: { requestId: "from-meta" },
    });
    expect(updates()).toContain("update credit_reservations");
  });
});
