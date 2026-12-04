/**
 * Plans and feature gates.
 *
 * This deployment is a public demo running on a fixed model budget
 * (`lib/budget.ts`), so a plan buys features, never more model time: Pro
 * has the same allowance as Free. Checkout runs in Stripe's test mode.
 *
 * `monthlyAllowance` is charged money, at the deployment's margin over
 * provider cost (4×), so $0.10 is $0.025 of Gemini Flash-Lite — a few
 * full idea sessions.
 */

import { fromMajor } from "@intelligo-dev/core/money";
import { definePlans, forPlans } from "@intelligo-dev/billing/plans";

const ALLOWANCE = fromMajor(0.1, "USD");

export const PLANS = definePlans({
  free: {
    name: "Free",
    slug: "free",
    description: "Pressure-test your ideas",
    priceOneTime: 0,
    targetAudience: "Solo founders",
    aiModelLabel: "Claude Haiku 5.5",
    monthlyAllowance: ALLOWANCE,
    limits: { ideaCards: 3, researchRuns: 1 },
    features: [
      "3 idea cards a month",
      "Unit economics on real model prices",
      "Build plan with install commands",
      "Share by link",
    ],
  },
  pro: {
    name: "Pro",
    slug: "pro",
    description: "For founders comparing many ideas",
    priceOneTime: 9,
    priceMonthly: 9,
    priceYearly: 90,
    targetAudience: "Founders and small teams",
    aiModelLabel: "Claude Haiku, Sonnet or Opus 5.5",
    monthlyAllowance: ALLOWANCE,
    limits: { ideaCards: 50, researchRuns: 10 },
    features: [
      "50 idea cards a month",
      "Talk it through on Sonnet or Opus",
      "Public cards in the gallery",
      "Up to 5 co-founders",
      "Stripe test mode: no real charge",
    ],
  },
});

const plans = forPlans(PLANS);

/** The partner's larger models, Sonnet and Opus (`lib/chat-models.ts`). */
export const PRO_MODELS = "pro_models";

/**
 * Which plans grant which feature. An unregistered feature is denied —
 * a registry item whose `featureKey` is missing here returns 403 on
 * every request, so add the key when you install the item.
 */
export const FEATURES = plans.features({
  assistant: ["free", "pro"],
  chat: ["free", "pro"],
  idea_cards: ["free", "pro"],
  research: ["free", "pro"],
  public_gallery: ["pro"],
  file_uploads: ["pro"],
  [PRO_MODELS]: ["pro"],
});

/** The plan limit each counted action reads. */
export const ACTION_LIMIT_KEYS = {
  idea_card: "ideaCards",
  research_run: "researchRuns",
} as const;

export const TEAM_MEMBER_LIMITS = plans.values({
  free: 2,
  pro: 5,
});

/** Chat requests per minute per workspace. */
export const RATE_LIMITS = plans.values({
  free: 6,
  pro: 12,
});
