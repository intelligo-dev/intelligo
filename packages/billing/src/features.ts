/**
 * Feature checking: resolves a workspace's plan from its subscription
 * (or active trial) and checks the `feature_flags` table for runtime
 * overrides before falling back to the registered feature matrix.
 * A failed read of the plan degrades to the registered defaults; a
 * failed read of the flags refuses the feature, since it may be the
 * read that would have seen a kill switch.
 */

import { db } from "@intelligo-dev/core/db";
import { featureFlags } from "@intelligo-dev/core/db/schema";
import { createLogger } from "@intelligo-dev/core/logger";
import { eq } from "drizzle-orm";
import { getWorkspaceSubscription, subscriptionEntitles } from "./queries";
import { hasActiveTrial } from "./trial";
import {
  getDefaultProductSlug,
  getProductFeatures,
  getTeamMemberLimit,
  getTrialPlanSlug,
  type ProductFeatureMatrix,
} from "./plan-registry";

/**
 * Which plans grant which feature, for the product this deployment
 * bills against. The matrix is product vocabulary; the composition root
 * registers it.
 *
 * Returns {} when nothing is registered, which denies every feature —
 * the safe direction for an access-control default.
 */
function featureMatrix(productSlug?: string): ProductFeatureMatrix {
  const slug = productSlug ?? getDefaultProductSlug();
  return getProductFeatures(slug) ?? {};
}

/** Feature name, as registered by the product. */
export type FeatureKey = string;

/**
 * The workspace's plan slug: its subscription's plan while the
 * subscription's status entitles it (see `subscriptionEntitles`), the
 * registered trial plan during an active trial, "free" otherwise (and
 * on error).
 */
export async function getWorkspacePlan(workspaceId: string): Promise<string> {
  return (await resolveWorkspacePlan(workspaceId)).plan;
}

/**
 * A plan or feature answer, and whether a failed read decided it. A
 * degraded answer is returned but never cached.
 */
type Resolved<T> = { value: T; degraded: boolean };

async function resolveWorkspacePlan(
  workspaceId: string
): Promise<{ plan: string; degraded: boolean }> {
  try {
    const subscriptionData = await getWorkspaceSubscription(workspaceId);
    const paidSlug =
      subscriptionData?.plan?.slug &&
      subscriptionEntitles(subscriptionData.subscription.status)
        ? subscriptionData.plan.slug
        : null;
    if (paidSlug && paidSlug !== "free") {
      return { plan: paidSlug, degraded: false };
    }

    // Every workspace carries a free subscription row, so the trial is
    // checked for a free plan as well as for no row at all.
    if (await hasActiveTrial(workspaceId)) {
      return { plan: getTrialPlanSlug(), degraded: false };
    }

    return { plan: "free", degraded: false };
  } catch (error) {
    console.error(
      "[getWorkspacePlan] Failed to query subscription data:",
      error
    );
    return { plan: "free", degraded: true };
  }
}

/**
 * In-process feature-lookup cache. Every chat turn calls hasFeature at
 * least once; without a cache that is a subscription + feature_flags
 * round-trip per message. A 60-second TTL is safe because the inputs
 * only change on a billing webhook or admin toggle, both of which call
 * invalidateFeatureCache. An answer computed while a read failed is not
 * cached, so the next call asks again. An expired entry is dropped when
 * it is read, expired entries are swept once the cache reaches
 * `FEATURE_CACHE_MAX_ENTRIES`, and past that the oldest entries go.
 */
const FEATURE_CACHE_TTL_MS = 60 * 1000;
const FEATURE_CACHE_MAX_ENTRIES = 10_000;
const featureCache = new Map<string, { value: boolean; expiresAt: number }>();

function cacheFeature(key: string, value: boolean, now: number): void {
  if (featureCache.size >= FEATURE_CACHE_MAX_ENTRIES) {
    for (const [cachedKey, entry] of featureCache) {
      if (entry.expiresAt <= now) featureCache.delete(cachedKey);
    }
    for (const oldest of featureCache.keys()) {
      if (featureCache.size < FEATURE_CACHE_MAX_ENTRIES) break;
      featureCache.delete(oldest);
    }
  }
  featureCache.set(key, { value, expiresAt: now + FEATURE_CACHE_TTL_MS });
}

/** How many answers the cache holds, expired ones included. */
export function featureCacheSize(): number {
  return featureCache.size;
}

function featureCacheKey(workspaceId: string, feature: string): string {
  return `${workspaceId}:${feature}`;
}

/**
 * Drop cached hasFeature results. With no argument, clears everything
 * (use from admin "toggle kill switch" handlers). With a workspaceId,
 * only that workspace's entries are dropped (use from subscription
 * change / trial conversion webhook).
 */
export function invalidateFeatureCache(workspaceId?: string): void {
  if (!workspaceId) {
    featureCache.clear();
    return;
  }
  const prefix = `${workspaceId}:`;
  for (const key of featureCache.keys()) {
    if (key.startsWith(prefix)) featureCache.delete(key);
  }
}

const log = createLogger("Features");

/**
 * A flag row's plans, or null when the column holds anything but a
 * list of slugs. The column is text an operator can edit: a plan's name
 * written without its brackets parses to a string, and a string
 * "includes" every slug that is a part of it.
 */
function enabledPlansOf(raw: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return Array.isArray(parsed) &&
    parsed.every((slug) => typeof slug === "string")
    ? (parsed as string[])
    : null;
}

/**
 * Whether the workspace's plan grants a feature.
 *
 * A `feature_flags` row overrides the registered matrix: `isActive=false`
 * blocks the feature globally (kill switch), otherwise its
 * `enabledPlans` JSON array decides. A row whose plans are not a list
 * of slugs is logged and the registered matrix decides, as it does with
 * no row; when the flags cannot be read, the feature is refused.
 * Results are cached in-process for 60 seconds (see
 * invalidateFeatureCache); one decided after a failed read is not.
 */
export async function hasFeature(
  workspaceId: string,
  feature: string
): Promise<boolean> {
  const now = Date.now();
  const key = featureCacheKey(workspaceId, feature);
  const cached = featureCache.get(key);
  if (cached) {
    if (cached.expiresAt > now) return cached.value;
    featureCache.delete(key);
  }

  const { value, degraded } = await computeHasFeature(workspaceId, feature);
  if (!degraded) cacheFeature(key, value, now);
  return value;
}

async function computeHasFeature(
  workspaceId: string,
  feature: string
): Promise<Resolved<boolean>> {
  const { plan, degraded } = await resolveWorkspacePlan(workspaceId);
  const answer = (value: boolean): Resolved<boolean> => ({ value, degraded });

  try {
    const dbFlagResult = await db
      .select()
      .from(featureFlags)
      .where(eq(featureFlags.name, feature))
      .limit(1);

    if (dbFlagResult.length > 0 && dbFlagResult[0]) {
      const dbFlag = dbFlagResult[0];

      // Kill switch: if isActive=false, block globally
      if (!dbFlag.isActive) {
        return answer(false);
      }

      const enabledPlans = enabledPlansOf(dbFlag.enabledPlans);
      if (enabledPlans) return answer(enabledPlans.includes(plan));
      log.error("A feature flag's plans are not a list of plan slugs", {
        feature,
      });
    }

    // No row, or one whose plans cannot be read: the registered matrix
    const allowed = featureMatrix()[feature];
    return answer(allowed ? allowed.includes(plan) : false);
  } catch (error) {
    console.error(
      `[hasFeature] DB query failed for feature "${feature}"; refusing it until the flags can be read:`,
      error
    );
    // Closed, not open: the read that failed is the one that would have
    // seen a kill switch, so the registered matrix cannot stand in for
    // it. Not cached, so the feature returns as soon as the database
    // answers again.
    return { value: false, degraded: true };
  }
}

/**
 * Thrown by `requireFeature`. `requiredPlans` is the registered matrix's
 * answer to "which plans grant this" — empty when the feature is not
 * registered, and not authoritative when a `feature_flags` row
 * overrides the matrix.
 */
export class FeatureNotAvailableError extends Error {
  readonly code = "feature_not_available";
  readonly feature: string;
  readonly currentPlan: string;
  readonly requiredPlans: readonly string[];

  constructor(
    feature: string,
    currentPlan: string,
    requiredPlans: readonly string[]
  ) {
    super(
      `Feature "${feature}" requires a plan upgrade. Current plan does not include this feature.`
    );
    this.name = "FeatureNotAvailableError";
    this.feature = feature;
    this.currentPlan = currentPlan;
    this.requiredPlans = requiredPlans;
  }
}

export function isFeatureNotAvailableError(
  error: unknown
): error is FeatureNotAvailableError {
  return error instanceof FeatureNotAvailableError;
}

/**
 * Require feature access or throw, for server actions that gate on a
 * feature.
 *
 * @throws {FeatureNotAvailableError} if the feature is not available on
 * the workspace's plan
 */
export async function requireFeature(
  workspaceId: string,
  feature: string
): Promise<void> {
  const allowed = await hasFeature(workspaceId, feature);
  if (!allowed) {
    throw new FeatureNotAvailableError(
      feature,
      await getWorkspacePlan(workspaceId),
      featureMatrix()[feature] ?? []
    );
  }
}

/**
 * Check the workspace plan's team member limit against the current
 * member count.
 */
export async function checkTeamMemberLimit(
  workspaceId: string,
  currentMemberCount: number
): Promise<{ allowed: boolean; limit: number; current: number }> {
  const plan = await getWorkspacePlan(workspaceId);
  const limit = getTeamMemberLimit(undefined, plan);

  if (limit === -1) {
    // Unlimited
    return { allowed: true, limit: -1, current: currentMemberCount };
  }

  return {
    allowed: currentMemberCount < limit,
    limit,
    current: currentMemberCount,
  };
}
