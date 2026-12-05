/**
 * Taking purchased credit back when the payment for it is refunded or
 * disputed at Stripe.
 *
 * The share of the purchase's grant that matches the share of the
 * payment refunded or disputed is debited from the workspace's balance,
 * never below zero: credit already spent stays spent. Each reversal is
 * recorded as a `usage_records` row of type `credit` with a positive
 * charge (credit removed), keyed by the purchase and the refund's charge
 * or the dispute, and as an audit event. The rows are read back under
 * the workspace lock settlement takes, so a redelivered event, a second
 * partial refund, or a dispute after a refund never takes back more than
 * the purchase granted.
 */

import { and, eq, like, sql } from "drizzle-orm";
import type Stripe from "stripe";

import { recordAuditEvent } from "@intelligo-dev/audit";
import { db } from "@intelligo-dev/core/db";
import {
  creditBalances,
  creditPurchases,
  usageRecords,
} from "@intelligo-dev/core/db/schema";
import { createLogger } from "@intelligo-dev/core/logger";

import { getStripe } from "./stripe";
import { lockWorkspace } from "./workspace-lock";

const log = createLogger("CreditReversal");

/** Purchase statuses after which the purchase is never granted again. */
export const REVERSED_PURCHASE_STATUSES = ["refunded", "disputed"] as const;

export type CreditReversalInput = {
  /** The Stripe payment intent the purchase was paid with. */
  paymentIntentId: string;
  /** The Checkout session that took the payment, when known. */
  checkoutSessionId?: string | null;
  /**
   * What this refund or dispute covers so far, as a share of the
   * payment: `covered` of `paid`, both in the payment's minor units.
   * For a refund it is the charge's cumulative refunded amount.
   */
  covered: number;
  paid: number;
  /** One per refunded charge or per dispute: `refund:<charge>`, `dispute:<id>`. */
  key: string;
  /** The status the purchase takes; null leaves it as it is. */
  status: (typeof REVERSED_PURCHASE_STATUSES)[number] | null;
  reason: "refund" | "dispute";
  /**
   * The key of a record that settles this one: when it exists, nothing
   * is taken and the purchase keeps its status. A dispute's opening
   * names its win, so one delivered after the win takes nothing.
   */
  unlessKey?: string;
};

type PurchaseRef = Pick<
  CreditReversalInput,
  "paymentIntentId" | "checkoutSessionId"
>;

export type CreditRestoreResult =
  | { outcome: "no_purchase" }
  /** Won before anything was taken, or already given back. */
  | { outcome: "nothing_to_restore"; purchaseId: string }
  | { outcome: "ledger_currency_mismatch"; purchaseId: string }
  | {
      outcome: "restored";
      purchaseId: string;
      /** What went back into the balance: what the dispute had debited. */
      creditedMicros: number;
      currency: string;
    };

const disputeKey = (disputeId: string) => `dispute:${disputeId}`;
const disputeWonKey = (disputeId: string) => `dispute-won:${disputeId}`;

export type CreditReversalResult =
  | { outcome: "no_purchase" }
  | { outcome: "not_granted"; purchaseId: string }
  | { outcome: "ledger_currency_mismatch"; purchaseId: string }
  | {
      outcome: "reversed";
      purchaseId: string;
      /** The credit this reversal covers, in micros. */
      reversedMicros: number;
      /** What was actually debited; less when the credit was already spent. */
      debitedMicros: number;
      currency: string;
    };

async function findPurchase(input: PurchaseRef) {
  const [byIntent] = await db
    .select()
    .from(creditPurchases)
    .where(eq(creditPurchases.stripePaymentIntentId, input.paymentIntentId))
    .limit(1);
  if (byIntent) return byIntent;
  if (!input.checkoutSessionId) return null;
  const [bySession] = await db
    .select()
    .from(creditPurchases)
    .where(eq(creditPurchases.stripeCheckoutSessionId, input.checkoutSessionId))
    .limit(1);
  return bySession ?? null;
}

/**
 * Take back the share of a credit purchase that a refund or dispute
 * covers. A payment that bought no credit (a subscription invoice)
 * answers `no_purchase`; a purchase that was never granted is marked
 * with `status`, so a late grant of it is refused, and nothing is
 * debited.
 */
export async function reverseCreditPurchase(
  input: CreditReversalInput
): Promise<CreditReversalResult> {
  const purchase = await findPurchase(input);
  if (!purchase) return { outcome: "no_purchase" };

  if (purchase.status !== "completed" && !isReversed(purchase.status)) {
    if (input.status) {
      await db
        .update(creditPurchases)
        .set({ status: input.status })
        .where(
          and(
            eq(creditPurchases.id, purchase.id),
            eq(creditPurchases.status, purchase.status)
          )
        );
    }
    return { outcome: "not_granted", purchaseId: purchase.id };
  }

  const granted = Math.max(0, Number(purchase.grantedMicros ?? 0));
  const currency = purchase.grantedCurrency;
  if (!currency || granted === 0 || input.paid <= 0) {
    return { outcome: "not_granted", purchaseId: purchase.id };
  }
  const share = Math.min(1, Math.max(0, input.covered / input.paid));
  const target = Math.min(granted, Math.floor(granted * share));
  const keyPrefix = `reversal:${purchase.id}:`;
  const requestId = `${keyPrefix}${input.key}`;
  const settledId = input.unlessKey ? `${keyPrefix}${input.unlessKey}` : null;

  const result = await db.transaction(
    async (tx): Promise<CreditReversalResult> => {
      await lockWorkspace(tx, purchase.workspaceId);
      const [prior] = await tx
        .select({
          forKey: sql<string>`coalesce(sum(case when ${usageRecords.requestId} = ${requestId} then ${usageRecords.chargedMicros} else 0 end), 0)`,
          total: sql<string>`coalesce(sum(${usageRecords.chargedMicros}), 0)`,
          settled: sql<string>`count(*) filter (where ${usageRecords.requestId} = ${settledId})`,
        })
        .from(usageRecords)
        .where(
          and(
            eq(usageRecords.workspaceId, purchase.workspaceId),
            eq(usageRecords.type, "credit"),
            like(usageRecords.requestId, `${keyPrefix}%`)
          )
        );
      const settled = Number(prior?.settled ?? 0) > 0;
      const reversed = settled
        ? 0
        : Math.min(
            target - Number(prior?.forKey ?? 0),
            granted - Number(prior?.total ?? 0)
          );

      if (input.status && !settled) {
        await tx
          .update(creditPurchases)
          .set({ status: input.status })
          .where(eq(creditPurchases.id, purchase.id));
      }
      if (reversed <= 0) {
        return {
          outcome: "reversed",
          purchaseId: purchase.id,
          reversedMicros: 0,
          debitedMicros: 0,
          currency,
        };
      }

      const [ledger] = await tx
        .select({
          balanceMicros: creditBalances.balanceMicros,
          currency: creditBalances.currency,
        })
        .from(creditBalances)
        .where(eq(creditBalances.workspaceId, purchase.workspaceId))
        .limit(1);
      if (ledger && ledger.currency !== currency) {
        return {
          outcome: "ledger_currency_mismatch",
          purchaseId: purchase.id,
        };
      }
      const debited = Math.min(
        reversed,
        Math.max(0, Number(ledger?.balanceMicros ?? 0))
      );
      if (ledger) {
        await tx
          .update(creditBalances)
          .set({
            balanceMicros: sql`${creditBalances.balanceMicros} - ${debited}`,
            totalPurchasedMicros: sql`greatest(${creditBalances.totalPurchasedMicros} - ${reversed}, 0)`,
            updatedAt: new Date(),
          })
          .where(eq(creditBalances.workspaceId, purchase.workspaceId));
      }
      await tx.insert(usageRecords).values({
        id: crypto.randomUUID(),
        workspaceId: purchase.workspaceId,
        userId: null,
        type: "credit",
        agent: "billing.reversal",
        chargedMicros: reversed,
        currency,
        requestId,
        metadata: JSON.stringify({
          reason: input.reason,
          purchaseId: purchase.id,
          debitedMicros: debited,
        }),
      });
      return {
        outcome: "reversed",
        purchaseId: purchase.id,
        reversedMicros: reversed,
        debitedMicros: debited,
        currency,
      };
    }
  );

  if (result.outcome === "ledger_currency_mismatch") {
    log.error("Workspace ledger is in another currency; credit not reversed", {
      workspaceId: purchase.workspaceId,
      purchaseId: purchase.id,
      grantedCurrency: currency,
    });
    return result;
  }
  if (result.outcome === "reversed" && result.reversedMicros > 0) {
    await recordReversal(purchase.workspaceId, input.reason, result);
  }
  return result;
}

/** The audit event and the log line of credit that was taken back. */
async function recordReversal(
  workspaceId: string,
  reason: CreditReversalInput["reason"],
  result: Extract<CreditReversalResult, { outcome: "reversed" }>
) {
  await recordAuditEvent({
    workspaceId,
    actorId: null,
    actorKind: "system",
    action: "billing.credit_reversed",
    resourceKind: "credit_purchase",
    resourceId: result.purchaseId,
    metadata: {
      reason,
      amount: result.reversedMicros,
      debited: result.debitedMicros,
      currency: result.currency,
    },
  });
  log.info("Purchased credit reversed", {
    workspaceId,
    purchaseId: result.purchaseId,
    reason,
    reversedMicros: result.reversedMicros,
    debitedMicros: result.debitedMicros,
  });
}

/** Take back the share of a purchase that a dispute covers. */
export function reverseDisputedCharge(
  dispute: Pick<Stripe.Dispute, "id" | "amount">,
  paid: number,
  purchase: PurchaseRef
): Promise<CreditReversalResult> {
  return reverseCreditPurchase({
    ...purchase,
    covered: dispute.amount,
    paid,
    key: disputeKey(dispute.id),
    status: "disputed",
    reason: "dispute",
    unlessKey: disputeWonKey(dispute.id),
  });
}

/**
 * Give back the credit a dispute took, once the dispute is closed in
 * the deployment's favour and the payment stands.
 *
 * What returns to the balance is what the dispute debited: credit that
 * was already spent when the dispute opened was never taken, so it is
 * not given a second time. The return is a `credit` usage row with a
 * negative charge under the dispute's own key, written under the
 * workspace lock, so a redelivery returns nothing more and the dispute's
 * opening, should it arrive late, finds the win and takes nothing. The
 * purchase goes back to `completed`, or to `refunded` when refunds
 * still cover the whole grant.
 */
export async function restoreDisputedCredit(
  disputeId: string,
  ref: PurchaseRef
): Promise<CreditRestoreResult> {
  const purchase = await findPurchase(ref);
  if (!purchase) return { outcome: "no_purchase" };

  const keyPrefix = `reversal:${purchase.id}:`;
  const takenId = `${keyPrefix}${disputeKey(disputeId)}`;
  const wonId = `${keyPrefix}${disputeWonKey(disputeId)}`;
  const granted = Math.max(0, Number(purchase.grantedMicros ?? 0));

  const result = await db.transaction(
    async (tx): Promise<CreditRestoreResult> => {
      await lockWorkspace(tx, purchase.workspaceId);
      const rows = await tx
        .select({
          requestId: usageRecords.requestId,
          chargedMicros: usageRecords.chargedMicros,
          currency: usageRecords.currency,
          metadata: usageRecords.metadata,
        })
        .from(usageRecords)
        .where(
          and(
            eq(usageRecords.workspaceId, purchase.workspaceId),
            eq(usageRecords.type, "credit"),
            like(usageRecords.requestId, `${keyPrefix}%`)
          )
        );
      if (rows.some((row) => row.requestId === wonId)) {
        return { outcome: "nothing_to_restore", purchaseId: purchase.id };
      }
      const taken = rows.find((row) => row.requestId === takenId);
      const reversed = Number(taken?.chargedMicros ?? 0);
      const currency = taken?.currency ?? purchase.grantedCurrency;
      if (!currency) {
        return { outcome: "nothing_to_restore", purchaseId: purchase.id };
      }
      const credited = Math.min(reversed, debitedBy(taken?.metadata, reversed));

      if (reversed > 0) {
        const ledger = await tx
          .update(creditBalances)
          .set({
            balanceMicros: sql`${creditBalances.balanceMicros} + ${credited}`,
            totalPurchasedMicros: sql`${creditBalances.totalPurchasedMicros} + ${reversed}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(creditBalances.workspaceId, purchase.workspaceId),
              eq(creditBalances.currency, currency)
            )
          )
          .returning({ id: creditBalances.id });
        if (ledger.length === 0 && credited > 0) {
          return {
            outcome: "ledger_currency_mismatch",
            purchaseId: purchase.id,
          };
        }
      }
      await tx.insert(usageRecords).values({
        id: crypto.randomUUID(),
        workspaceId: purchase.workspaceId,
        userId: null,
        type: "credit",
        agent: "billing.reversal",
        chargedMicros: -reversed,
        currency,
        requestId: wonId,
        metadata: JSON.stringify({
          reason: "dispute_won",
          purchaseId: purchase.id,
          creditedMicros: credited,
        }),
      });
      const stillReversed =
        rows.reduce((sum, row) => sum + Number(row.chargedMicros ?? 0), 0) -
        reversed;
      await tx
        .update(creditPurchases)
        .set({
          status:
            granted > 0 && stillReversed >= granted ? "refunded" : "completed",
        })
        .where(
          and(
            eq(creditPurchases.id, purchase.id),
            eq(creditPurchases.status, "disputed")
          )
        );
      return reversed > 0
        ? {
            outcome: "restored",
            purchaseId: purchase.id,
            creditedMicros: credited,
            currency,
          }
        : { outcome: "nothing_to_restore", purchaseId: purchase.id };
    }
  );

  if (result.outcome === "ledger_currency_mismatch") {
    log.error("Workspace ledger is in another currency; credit not restored", {
      workspaceId: purchase.workspaceId,
      purchaseId: purchase.id,
    });
    return result;
  }
  if (result.outcome === "restored") {
    await recordAuditEvent({
      workspaceId: purchase.workspaceId,
      actorId: null,
      actorKind: "system",
      action: "billing.credit_restored",
      resourceKind: "credit_purchase",
      resourceId: purchase.id,
      metadata: {
        reason: "dispute_won",
        amount: result.creditedMicros,
        currency: result.currency,
      },
    });
    log.info("Disputed credit restored", {
      workspaceId: purchase.workspaceId,
      purchaseId: purchase.id,
      creditedMicros: result.creditedMicros,
    });
  }
  return result;
}

/** What a reversal row says it debited; the whole reversal when it does not say. */
function debitedBy(metadata: string | null | undefined, fallback: number) {
  if (!metadata) return fallback;
  try {
    const debited = Number(
      (JSON.parse(metadata) as { debitedMicros?: unknown }).debitedMicros
    );
    return Number.isFinite(debited) && debited >= 0 ? debited : fallback;
  } catch {
    return fallback;
  }
}

/** Reverse the share of a purchase that a charge's refunds cover so far. */
export function reverseRefundedCharge(
  charge: Stripe.Charge,
  paymentIntentId: string,
  checkoutSessionId: string | null
): Promise<CreditReversalResult> {
  return reverseCreditPurchase({
    paymentIntentId,
    checkoutSessionId,
    covered: charge.amount_refunded,
    paid: charge.amount,
    key: `refund:${charge.id}`,
    status: charge.refunded ? "refunded" : null,
    reason: "refund",
  });
}

/**
 * Take back what has been refunded of a granted purchase's payment.
 *
 * A refund handled while its purchase was still pending had no credit
 * to take back, and Stripe delivers events in no fixed order, so a
 * partial refund can be handled before the grant it applies to. After
 * a grant, and on every redelivery that finds the purchase granted,
 * the payment's charges are read from Stripe and each refunded one is
 * reversed under the key its own `charge.refunded` uses: the reversal
 * per key is idempotent, so the two never take one refund back twice.
 * A failed read throws, the delivery is retried, and the retry finds
 * the purchase granted and reads again.
 */
export async function reverseRefundsSinceGrant(
  paymentIntentId: string | null,
  checkoutSessionId: string
): Promise<void> {
  if (!paymentIntentId) return;
  const charges = await getStripe().charges.list({
    payment_intent: paymentIntentId,
    limit: 100,
  });
  for (const charge of charges.data) {
    if (charge.amount_refunded <= 0) continue;
    await reverseRefundedCharge(charge, paymentIntentId, checkoutSessionId);
  }
}

function isReversed(status: string): boolean {
  return (REVERSED_PURCHASE_STATUSES as readonly string[]).includes(status);
}
