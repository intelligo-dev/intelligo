/**
 * The Stripe events about a charge after it was paid: a refund, a
 * dispute opened and a dispute closed. Each moves the credit a purchase
 * granted and is idempotent, as every webhook handler is.
 */

import type Stripe from "stripe";

import { createLogger } from "@intelligo-dev/core/logger";

import {
  restoreDisputedCredit,
  reverseDisputedCharge,
  reverseRefundedCharge,
} from "./credit-reversal";
import { getStripe } from "./stripe";
import { idOf } from "./webhook-shapes";

const log = createLogger("Webhook");

/** The Checkout session that took a payment, asked of Stripe. */
async function checkoutSessionFor(paymentIntentId: string) {
  const sessions = await getStripe().checkout.sessions.list({
    payment_intent: paymentIntentId,
    limit: 1,
  });
  return sessions.data[0]?.id ?? null;
}

/**
 * Handle charge.refunded
 *
 * A credit purchase refunded in whole or in part takes the matching
 * share of its credit back out of the workspace's balance. The charge
 * carries what has been refunded so far, so every partial refund
 * reverses up to that total and a redelivery reverses nothing more. A
 * full refund marks the purchase `refunded`.
 */
export async function handleChargeRefunded(charge: Stripe.Charge) {
  const paymentIntentId = idOf(charge.payment_intent);
  if (!paymentIntentId || charge.amount_refunded <= 0) return;

  const result = await reverseRefundedCharge(
    charge,
    paymentIntentId,
    await checkoutSessionFor(paymentIntentId)
  );
  if (result.outcome === "no_purchase") {
    log.debug("Refunded charge bought no credit", { chargeId: charge.id });
  }
}

/**
 * Handle charge.dispute.created
 *
 * A disputed credit purchase is marked `disputed` and the disputed share
 * of its credit is taken back out of the workspace's balance at once,
 * rather than when the dispute is decided.
 */
export async function handleChargeDisputeCreated(dispute: Stripe.Dispute) {
  const charge =
    typeof dispute.charge === "string"
      ? await getStripe().charges.retrieve(dispute.charge)
      : dispute.charge;
  const paymentIntentId =
    idOf(dispute.payment_intent) ?? idOf(charge.payment_intent);
  if (!paymentIntentId) return;

  const result = await reverseDisputedCharge(dispute, charge.amount, {
    paymentIntentId,
    checkoutSessionId: await checkoutSessionFor(paymentIntentId),
  });
  if (result.outcome === "no_purchase") {
    log.debug("Disputed charge bought no credit", { disputeId: dispute.id });
  }
}

/** How a dispute ends when the payment stands. */
const DISPUTE_KEPT_STATUSES = ["won", "warning_closed"];

/**
 * Handle charge.dispute.closed
 *
 * A dispute closed in the deployment's favour (`won`, or an inquiry
 * closed without becoming a dispute) leaves the payment standing, so
 * the credit its opening took is given back and the purchase is
 * `completed` again. A lost dispute changes nothing: the credit stays
 * taken.
 */
export async function handleChargeDisputeClosed(dispute: Stripe.Dispute) {
  if (!DISPUTE_KEPT_STATUSES.includes(dispute.status)) return;
  const paymentIntentId =
    idOf(dispute.payment_intent) ??
    idOf(
      typeof dispute.charge === "string"
        ? (await getStripe().charges.retrieve(dispute.charge)).payment_intent
        : dispute.charge.payment_intent
    );
  if (!paymentIntentId) return;

  const result = await restoreDisputedCredit(dispute.id, {
    paymentIntentId,
    checkoutSessionId: await checkoutSessionFor(paymentIntentId),
  });
  if (result.outcome === "no_purchase") {
    log.debug("Closed dispute was over no credit purchase", {
      disputeId: dispute.id,
    });
  }
}
