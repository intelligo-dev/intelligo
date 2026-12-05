/**
 * What the webhook handlers read out of a Stripe payload, and the audit
 * row they leave: the shapes that differ between Stripe API versions,
 * the plan a subscription is on, and one writer for the trail.
 */

import type Stripe from "stripe";

import { recordAuditEvent } from "@intelligo-dev/audit";

import { getProductPlans, getRegisteredProductSlugs } from "./plan-registry";
import { planRowId } from "./plan-rows";

/** The id of a Stripe reference that may arrive expanded. */
export function idOf(reference: string | { id: string } | null | undefined) {
  if (!reference) return null;
  return typeof reference === "string" ? reference : reference.id;
}

type PeriodBounds = {
  current_period_start?: number;
  current_period_end?: number;
};

/**
 * A subscription's billing period, in epoch seconds, or null when the
 * payload carries none.
 *
 * The API version pinned in `./stripe` puts the two bounds on the
 * subscription; versions from 2025-03-31 on put them on each item, which
 * is what the installed types declare and what a webhook endpoint
 * created on a newer account version delivers. Both are read, item
 * first.
 */
export function subscriptionPeriod(
  subscription: Stripe.Subscription
): { start: number; end: number } | null {
  const item = subscription.items?.data?.[0] as PeriodBounds | undefined;
  const top = subscription as unknown as PeriodBounds;
  const start = item?.current_period_start ?? top.current_period_start;
  const end = item?.current_period_end ?? top.current_period_end;
  return typeof start === "number" && typeof end === "number"
    ? { start, end }
    : null;
}

export function periodColumns(subscription: Stripe.Subscription) {
  const period = subscriptionPeriod(subscription);
  if (!period) return {};
  return {
    currentPeriodStart: new Date(period.start * 1000),
    currentPeriodEnd: new Date(period.end * 1000),
  };
}

/**
 * The subscription an invoice bills: `parent.subscription_details` from
 * API version 2025-03-31 on, the top-level `subscription` before it.
 */
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const legacy = (
    invoice as unknown as { subscription?: string | { id: string } | null }
  ).subscription;
  const reference =
    invoice.parent?.subscription_details?.subscription ?? legacy ?? null;
  if (!reference) return null;
  return typeof reference === "string" ? reference : reference.id;
}

/**
 * The `plans` row for a Stripe price: the registered plan that sells
 * under it, monthly or yearly. Null when no registered plan does.
 */
export function planIdForPrice(priceId: string | undefined): string | null {
  if (!priceId) return null;
  for (const productSlug of getRegisteredProductSlugs()) {
    const catalogue = getProductPlans(productSlug) ?? {};
    for (const plan of Object.values(catalogue)) {
      if (
        plan.stripePriceIdMonthly === priceId ||
        plan.stripePriceIdYearly === priceId
      ) {
        return planRowId(plan.slug);
      }
    }
  }
  return null;
}

/**
 * The plan a Stripe subscription is on. The price it bills decides,
 * because that is what changes when a customer switches plan in the
 * portal; the `planId` metadata written at checkout is the fallback for
 * a price no registered plan carries.
 */
export function resolvePlanId(
  subscription: Stripe.Subscription,
  metadataPlanId?: string | null
): string | null {
  const price = subscription.items?.data?.[0]?.price;
  return (
    planIdForPrice(price?.id) ??
    metadataPlanId ??
    subscription.metadata?.planId ??
    price?.metadata?.planId ??
    null
  );
}

/**
 * A row in the workspace's audit trail for what the payment provider
 * changed: no person did it, so the actor is the system. The row is by
 * the provider's subscription id, which is what support looks up.
 */
export function audited(
  action: string,
  workspaceId: string,
  stripeSubscriptionId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  return recordAuditEvent({
    workspaceId,
    actorId: null,
    actorKind: "system",
    action,
    resourceKind: "subscription",
    resourceId: stripeSubscriptionId,
    metadata,
  });
}
