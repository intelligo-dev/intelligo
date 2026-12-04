import "server-only";

/**
 * Cross-tenant usage, revenue and plan read models for a platform
 * console: what the platform spent on providers, on which models, for
 * which users, what it was paid, and which plans its workspaces are on.
 * Cross-tenant by design: each checks that a platform admin is asking.
 *
 * Amounts are `Money`: provider cost is always USD micros, and a charge
 * is in the currency it was recorded in. A product converts or formats
 * at its edge (`formatMoney`, `toMajor`), never by re-deriving the
 * engine's arithmetic.
 */

import { db } from "@intelligo-dev/core/db";

import { assertPlatformAdmin } from "./gate";
import {
  financeEvents,
  organization,
  payments,
  plans,
  subscriptions,
  usageRecords,
  users,
} from "@intelligo-dev/core/db/schema";
import {
  add,
  currency,
  fromMinor,
  fromStripeMinor,
  money,
  type Money,
} from "@intelligo-dev/core/money";
import {
  PROVIDER_CURRENCY,
  type BillingRate,
} from "@intelligo-dev/executions/pricing";

import { expectedChargeFor } from "./usage-audit";
import { and, count, desc, eq, gte, isNotNull, ne, sql } from "drizzle-orm";

const costSum = sql<string>`coalesce(sum(${usageRecords.providerCostMicros}), 0)`;
const usd = (micros: unknown): Money =>
  money(Number(micros ?? 0), PROVIDER_CURRENCY);

/**
 * The period a usage read covers. Without `since` it covers every
 * record there has ever been, which is a scan of the whole table: a
 * page that loads on every visit should name one.
 */
export type UsagePeriod = { since?: Date };

const within = (period: UsagePeriod | undefined) =>
  period?.since ? gte(usageRecords.recordedAt, period.since) : undefined;

/** Provider cost across every recorded request, or those of a period. */
export async function getProviderCostTotal(
  period?: UsagePeriod
): Promise<Money> {
  await assertPlatformAdmin();
  const [row] = await db
    .select({ micros: costSum })
    .from(usageRecords)
    .where(within(period));
  return usd(row?.micros);
}

export type UsageByModelRow = {
  model: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /**
   * Of `inputTokens`, those read from the provider's prompt cache: how
   * well caching works for the model. Rows from before the count was
   * kept add nothing to it.
   */
  cacheReadTokens: number;
  providerCost: Money;
};

/** The models that cost the most, with their token totals. */
export async function getUsageByModel(
  limit = 20,
  period?: UsagePeriod
): Promise<UsageByModelRow[]> {
  await assertPlatformAdmin();
  const rows = await db
    .select({
      model: usageRecords.model,
      requests: count(),
      inputTokens: sql<string>`coalesce(sum(${usageRecords.inputTokens}), 0)`,
      outputTokens: sql<string>`coalesce(sum(${usageRecords.outputTokens}), 0)`,
      cacheReadTokens: sql<string>`coalesce(sum(${usageRecords.cacheReadTokens}), 0)`,
      micros: costSum,
    })
    .from(usageRecords)
    // Work that ran on a model, fixed-price work included; not credits.
    .where(
      and(
        ne(usageRecords.type, "credit"),
        isNotNull(usageRecords.model),
        within(period)
      )
    )
    .groupBy(usageRecords.model)
    .orderBy(desc(costSum))
    .limit(limit);
  return rows.map((r) => ({
    model: r.model,
    requests: Number(r.requests),
    inputTokens: Number(r.inputTokens),
    outputTokens: Number(r.outputTokens),
    cacheReadTokens: Number(r.cacheReadTokens),
    providerCost: usd(r.micros),
  }));
}

export type UsageByUserRow = {
  /** Null for the work no signed-in user started, summed as one row. */
  userId: string | null;
  name: string | null;
  email: string | null;
  requests: number;
  totalTokens: number;
  providerCost: Money;
};

/** The users who cost the most, across every workspace. */
export async function getUsageByUser(
  limit = 20,
  period?: UsagePeriod
): Promise<UsageByUserRow[]> {
  await assertPlatformAdmin();
  const rows = await db
    .select({
      userId: usageRecords.userId,
      name: users.name,
      email: users.email,
      requests: count(),
      totalTokens: sql<string>`coalesce(sum(${usageRecords.totalTokens}), 0)`,
      micros: costSum,
    })
    .from(usageRecords)
    .leftJoin(users, eq(users.id, usageRecords.userId))
    // A credit is money given back, not a request anyone made.
    .where(and(ne(usageRecords.type, "credit"), within(period)))
    .groupBy(usageRecords.userId, users.name, users.email)
    .orderBy(desc(costSum))
    .limit(limit);
  return rows.map((r) => ({
    userId: r.userId,
    name: r.name ?? null,
    email: r.email ?? null,
    requests: Number(r.requests),
    totalTokens: Number(r.totalTokens),
    providerCost: usd(r.micros),
  }));
}

/**
 * Stripe events that each record money received once. `invoice.paid`
 * covers every invoice, the first of a subscription included, so the
 * subscription checkout's own `checkout.session.completed` is left out.
 * A one-time checkout creates no invoice and counts when its session
 * says it was paid: `checkout.session.completed` for an immediate
 * method, `checkout.session.async_payment_succeeded` for a delayed one
 * (whose `completed` arrived unpaid). A session whose recorded payload
 * was truncated no longer says, and is not counted.
 */
const stripeMoneyReceived = sql<boolean>`case
  when ${financeEvents.type} = 'invoice.paid' then true
  when ${financeEvents.type} in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    then (${financeEvents.metadata}::jsonb ->> 'mode') = 'payment'
      and (${financeEvents.metadata}::jsonb ->> 'payment_status') = 'paid'
  else false
end`;

/**
 * Gross revenue, one `Money` per currency it was taken in, largest
 * first: every Stripe payment received (see `stripeMoneyReceived`) plus
 * every paid invoice of a registered payment provider (`payments`).
 * Refunds and provider fees are not subtracted, and no currency is
 * converted into another.
 */
export async function getRevenue(): Promise<Money[]> {
  await assertPlatformAdmin();
  const [stripe, local] = await Promise.all([
    db
      .select({
        currency: sql<string>`upper(${financeEvents.currency})`,
        minor: sql<string>`coalesce(sum(${financeEvents.amountMinor}), 0)`,
      })
      .from(financeEvents)
      .where(
        sql`${financeEvents.amountMinor} is not null and ${financeEvents.currency} is not null and ${stripeMoneyReceived}`
      )
      .groupBy(sql`upper(${financeEvents.currency})`),
    db
      .select({
        currency: sql<string>`upper(${payments.currency})`,
        minor: sql<string>`coalesce(sum(${payments.amountMinor}), 0)`,
      })
      .from(payments)
      .where(eq(payments.status, "paid"))
      .groupBy(sql`upper(${payments.currency})`),
  ]);

  const totals = new Map<string, Money>();
  const amounts = [
    ...stripe.map((row) => fromStripeMinor(Number(row.minor), row.currency)),
    ...local.map((row) => fromMinor(Number(row.minor), row.currency)),
  ];
  for (const amount of amounts) {
    const sum = totals.get(amount.currency);
    totals.set(amount.currency, sum ? add(sum, amount) : amount);
  }
  return [...totals.values()].sort((a, b) => b.amount - a.amount);
}

export type PlanDistributionRow = {
  planSlug: string;
  subscriptions: number;
};

/** How many workspaces hold a subscription on each plan. */
export async function getPlanDistribution(): Promise<PlanDistributionRow[]> {
  await assertPlatformAdmin();
  const rows = await db
    .select({ planSlug: plans.slug, n: count() })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .groupBy(plans.slug);
  return rows.map((r) => ({
    planSlug: r.planSlug,
    subscriptions: Number(r.n),
  }));
}

export type UsageRecordRow = {
  id: string;
  recordedAt: Date;
  workspaceName: string | null;
  userEmail: string | null;
  model: string | null;
  agent: string | null;
  inputTokens: number;
  outputTokens: number;
  providerCost: Money;
  /** The rate the charge was computed at; null for a record with none. */
  rate: BillingRate | null;
  charged: Money;
  /**
   * What the recorded rate applied to the recorded cost gives. A charge
   * that differs means the pricing pipeline is broken somewhere. Zero
   * for work the platform paid for. Null for a record not priced from a
   * provider's cost: a fixed charge (`type` `fixed_charge`) or a credit
   * (`credit`, negative).
   */
  expectedCharge: Money | null;
  /** `ai_tokens`, `fixed_charge` or `credit`. */
  type: string;
  /** `platform` when the deployment paid for the work; null when the workspace did. */
  billTo: "platform" | null;
};

/** How many usage records there are, for paging `listUsageRecords`. */
export async function countUsageRecords(period?: UsagePeriod): Promise<number> {
  await assertPlatformAdmin();
  const [row] = await db
    .select({ n: count() })
    .from(usageRecords)
    .where(within(period));
  return Number(row?.n ?? 0);
}

/**
 * The most recent usage records, each with its charge audited; `offset`
 * skips that many of the newest, for the next page.
 */
export async function listUsageRecords(
  limit = 200,
  offset = 0
): Promise<UsageRecordRow[]> {
  await assertPlatformAdmin();
  const rows = await db
    .select({
      id: usageRecords.id,
      recordedAt: usageRecords.recordedAt,
      workspaceName: organization.name,
      userEmail: users.email,
      model: usageRecords.model,
      agent: usageRecords.agent,
      inputTokens: usageRecords.inputTokens,
      outputTokens: usageRecords.outputTokens,
      providerCostMicros: usageRecords.providerCostMicros,
      marginBp: usageRecords.marginBp,
      usdRateMicros: usageRecords.usdRateMicros,
      chargedMicros: usageRecords.chargedMicros,
      currency: usageRecords.currency,
      type: usageRecords.type,
      billTo: usageRecords.billTo,
    })
    .from(usageRecords)
    .leftJoin(organization, eq(organization.id, usageRecords.workspaceId))
    .leftJoin(users, eq(users.id, usageRecords.userId))
    .orderBy(desc(usageRecords.recordedAt), desc(usageRecords.id))
    .limit(Math.min(Math.max(1, limit), 1000))
    .offset(Math.max(0, Math.floor(offset)));

  return rows.map((r) => {
    const providerCost = usd(r.providerCostMicros);
    const rate: BillingRate | null =
      r.usdRateMicros > 0
        ? {
            currency: currency(r.currency),
            usdRateMicros: r.usdRateMicros,
            marginBp: r.marginBp,
          }
        : null;
    const billTo = r.billTo === "platform" ? ("platform" as const) : null;
    const expectedCharge = expectedChargeFor({
      type: r.type,
      billTo,
      providerCost,
      rate,
    });
    return {
      id: r.id,
      recordedAt: r.recordedAt,
      workspaceName: r.workspaceName ?? null,
      userEmail: r.userEmail ?? null,
      model: r.model,
      agent: r.agent,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      providerCost,
      rate,
      charged: money(r.chargedMicros, currency(r.currency)),
      expectedCharge,
      type: r.type,
      billTo,
    };
  });
}
