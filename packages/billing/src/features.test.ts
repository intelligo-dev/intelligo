/**
 * features.ts tests — focused on the in-process hasFeature cache and
 * its invalidation hooks. The cache is the difference between one DB
 * round-trip per chat turn and one per minute, so the contract that
 * webhook handlers use to drop entries needs an explicit guard.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getWorkspaceSubscription: vi.fn(),
  hasActiveTrial: vi.fn(),
  selectLimit: vi.fn(),
  selectWhere: vi.fn(),
  selectFrom: vi.fn(),
  select: vi.fn(),
}));

vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    select: mocks.select,
  },
}));

vi.mock("@intelligo-dev/core/db/schema", () => ({
  featureFlags: { name: "name" },
}));

vi.mock("./queries", async () => ({
  getWorkspaceSubscription: mocks.getWorkspaceSubscription,
  subscriptionEntitles: (
    await vi.importActual<typeof import("./queries")>("./queries")
  ).subscriptionEntitles,
}));

vi.mock("./trial", () => ({
  hasActiveTrial: mocks.hasActiveTrial,
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((col: unknown, val: unknown) => ({ op: "eq", col, val })),
}));

import {
  getWorkspacePlan,
  hasFeature,
  invalidateFeatureCache,
  isFeatureNotAvailableError,
  requireFeature,
} from "./features";
import {
  clearTrialConfig,
  registerProductFeatures,
  registerTrialConfig,
  setDefaultProductSlug,
} from "./plan-registry";

const onPlan = (slug: string, status = "active") => ({
  subscription: { status },
  plan: { slug },
});

// The feature matrix is product-owned and registered by the
// composition root, so the test registers what it asserts on.
setDefaultProductSlug("acme");
registerProductFeatures("acme", {
  advisor: ["free", "standard", "pro"],
  detailed_assessment: ["standard", "pro"],
  vision: ["standard", "pro"],
  web_search: ["pro"],
});

beforeEach(() => {
  vi.resetAllMocks();

  mocks.selectWhere.mockReturnValue({ limit: mocks.selectLimit });
  mocks.selectFrom.mockReturnValue({ where: mocks.selectWhere });
  mocks.select.mockReturnValue({ from: mocks.selectFrom });

  // No DB feature_flag override — fall through to the registered matrix.
  mocks.selectLimit.mockResolvedValue([]);

  mocks.hasActiveTrial.mockResolvedValue(false);

  // Default: workspace is on the free plan.
  mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("free"));

  // Drop any cache entries left over from a previous test in this file.
  invalidateFeatureCache();
});

describe("hasFeature in-process cache", () => {
  it("hits the DB once for repeated calls within the TTL window", async () => {
    const a = await hasFeature("ws-1", "advisor");
    const b = await hasFeature("ws-1", "advisor");
    const c = await hasFeature("ws-1", "advisor");

    expect([a, b, c]).toEqual([true, true, true]);
    // free plan has advisor — but more importantly, only one
    // subscription lookup happened across all three calls.
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(1);
  });

  it("keys the cache by (workspaceId, feature) — different features miss separately", async () => {
    await hasFeature("ws-1", "advisor");
    await hasFeature("ws-1", "detailed_assessment");

    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(2);
  });

  it("workspace-scoped invalidate drops only that workspace's entries", async () => {
    await hasFeature("ws-1", "advisor");
    await hasFeature("ws-2", "advisor");
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(2);

    invalidateFeatureCache("ws-1");

    await hasFeature("ws-1", "advisor"); // misses → DB read
    await hasFeature("ws-2", "advisor"); // hits → no DB read

    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(3);
  });

  it("global invalidate (no arg) drops every entry", async () => {
    await hasFeature("ws-1", "advisor");
    await hasFeature("ws-2", "advisor");
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(2);

    invalidateFeatureCache();

    await hasFeature("ws-1", "advisor");
    await hasFeature("ws-2", "advisor");

    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(4);
  });

  it("invalidate with a workspace that has no entries is a safe no-op", async () => {
    await hasFeature("ws-1", "advisor");
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(1);

    invalidateFeatureCache("ws-unknown");

    await hasFeature("ws-1", "advisor"); // still cached
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(1);
  });

  it("post-upgrade webhook flow: tier flip is visible immediately after invalidation", async () => {
    // First read: workspace is free, asks for a paid-only feature.
    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("free"));
    const before = await hasFeature("ws-1", "detailed_assessment");
    expect(before).toBe(false);

    // Stripe checkout completes; webhook flips the workspace to standard
    // and calls invalidateFeatureCache(workspaceId).
    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("standard"));
    invalidateFeatureCache("ws-1");

    const after = await hasFeature("ws-1", "detailed_assessment");
    expect(after).toBe(true);
    // Two cache misses total — pre-upgrade and post-invalidate.
    expect(mocks.getWorkspaceSubscription).toHaveBeenCalledTimes(2);
  });

  it("does not cache a denial decided while the plan could not be read", async () => {
    mocks.getWorkspaceSubscription.mockRejectedValueOnce(new Error("reset"));
    expect(await hasFeature("ws-1", "detailed_assessment")).toBe(false);

    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro"));
    expect(await hasFeature("ws-1", "detailed_assessment")).toBe(true);
  });

  it("refuses a feature while the kill-switch read fails, and does not cache that", async () => {
    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro"));
    // The plan grants it, but the flag that could switch it off cannot be read.
    mocks.selectLimit.mockRejectedValueOnce(new Error("reset"));
    expect(await hasFeature("ws-1", "web_search")).toBe(false);

    // Once the database answers, the flag decides again.
    mocks.selectLimit.mockResolvedValue([]);
    expect(await hasFeature("ws-1", "web_search")).toBe(true);
  });

  it("drops expired answers instead of keeping every key it ever saw", async () => {
    vi.useFakeTimers();
    try {
      const { featureCacheSize } = await import("./features");
      for (let i = 0; i < 10_000; i++) await hasFeature(`ws-${i}`, "advisor");
      expect(featureCacheSize()).toBe(10_000);

      vi.advanceTimersByTime(61_000);
      await hasFeature("ws-new", "advisor");
      expect(featureCacheSize()).toBe(1);

      await hasFeature("ws-new", "advisor");
      vi.advanceTimersByTime(61_000);
      await hasFeature("ws-new", "advisor");
      expect(featureCacheSize()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a feature flag row an operator edited", () => {
  const flag = (enabledPlans: string, isActive = true) => [
    { name: "web_search", isActive, enabledPlans },
  ];

  it("decides by its list of plans when the list is one", async () => {
    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("standard"));
    mocks.selectLimit.mockResolvedValue(flag('["standard"]'));
    // The registered matrix grants web_search to pro only: the row wins.
    expect(await hasFeature("ws-1", "web_search")).toBe(true);
  });

  it.each([
    ["text that is not JSON", "standard, pro"],
    ["a plan's name in place of a list", '"standard"'],
    ["an object", '{"standard":true}'],
    ["a list holding something that is not a plan", '["standard", 7]'],
    ["null", "null"],
  ])(
    "falls back to the registered plans for %s, never to a substring match",
    async (_what, enabledPlans) => {
      mocks.selectLimit.mockResolvedValue(flag(enabledPlans));

      // `"standard"` as a string contains "standard" and "and": a row
      // read as a string would grant the feature to both.
      mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("standard"));
      expect(await hasFeature("ws-1", "web_search")).toBe(false);

      invalidateFeatureCache();
      mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro"));
      expect(await hasFeature("ws-2", "web_search")).toBe(true);
    }
  );

  it("still switches the feature off for everyone, whatever its list says", async () => {
    mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro"));
    mocks.selectLimit.mockResolvedValue(flag("not json", false));
    expect(await hasFeature("ws-1", "web_search")).toBe(false);
  });
});

describe("getWorkspacePlan", () => {
  it.each(["active", "trialing", "past_due"])(
    "keeps the subscription's plan while its status is %s",
    async (status) => {
      mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro", status));
      expect(await getWorkspacePlan("ws-1")).toBe("pro");
    }
  );

  it.each(["canceled", "unpaid", "incomplete", "incomplete_expired", "paused"])(
    "resolves a %s subscription to the free plan",
    async (status) => {
      mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro", status));
      expect(await getWorkspacePlan("ws-1")).toBe("free");
      expect(await hasFeature("ws-1", "web_search")).toBe(false);
    }
  );

  describe("during an active trial", () => {
    beforeEach(() => {
      mocks.hasActiveTrial.mockResolvedValue(true);
      clearTrialConfig();
    });

    const trial = {
      initialCredits: 0,
      grant: null,
      durationDays: 14,
      warningThreshold: 0.2,
      reminderDaysBeforeExpiry: 3,
    };

    it("grants the plan the product's trial names", async () => {
      registerTrialConfig("acme", { ...trial, planSlug: "standard" });
      expect(await getWorkspacePlan("ws-1")).toBe("standard");
    });

    it('grants "pro" when the trial names no plan', async () => {
      registerTrialConfig("acme", trial);
      expect(await getWorkspacePlan("ws-1")).toBe("pro");
    });

    it("applies to a workspace with no subscription row and to one whose paid plan ended", async () => {
      registerTrialConfig("acme", { ...trial, planSlug: "standard" });
      mocks.getWorkspaceSubscription.mockResolvedValue(null);
      expect(await getWorkspacePlan("ws-1")).toBe("standard");
      mocks.getWorkspaceSubscription.mockResolvedValue(
        onPlan("pro", "canceled")
      );
      expect(await getWorkspacePlan("ws-1")).toBe("standard");
    });

    it("never overrides a paid plan in force", async () => {
      registerTrialConfig("acme", { ...trial, planSlug: "standard" });
      mocks.getWorkspaceSubscription.mockResolvedValue(onPlan("pro"));
      expect(await getWorkspacePlan("ws-1")).toBe("pro");
      expect(mocks.hasActiveTrial).not.toHaveBeenCalled();
    });
  });
});

describe("requireFeature", () => {
  it("resolves when the plan grants the feature", async () => {
    await expect(requireFeature("ws-1", "advisor")).resolves.toBeUndefined();
  });

  it("throws a typed error naming the feature, the plan and the plans that grant it", async () => {
    const error = await requireFeature("ws-1", "web_search").catch((e) => e);

    expect(isFeatureNotAvailableError(error)).toBe(true);
    expect(error).toMatchObject({
      name: "FeatureNotAvailableError",
      code: "feature_not_available",
      feature: "web_search",
      currentPlan: "free",
      requiredPlans: ["pro"],
      message:
        'Feature "web_search" requires a plan upgrade. Current plan does not include this feature.',
    });
  });

  it("reports no granting plans for a feature nobody registered", async () => {
    const error = await requireFeature("ws-1", "unregistered").catch((e) => e);
    expect(error.requiredPlans).toEqual([]);
  });
});
