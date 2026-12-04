/**
 * Payments taken through a registered payment provider — QR-and-poll
 * methods such as QPay, SocialPay, PIX or UPI — recorded and granted on
 * the server.
 *
 * Opening an invoice writes a `payments` row with the price the server
 * decided, so nothing the browser sends later can change who pays or
 * what it costs. The row is written before the provider is asked, so the
 * provider is handed its id and no invoice the provider issues goes
 * unrecorded; an invoice still unpaid after its expiry is cancelled at
 * the provider and marked failed. Settling asks the provider that issued the invoice
 * whether it was paid and, when it was, marks the row fulfilled and
 * applies the grant in one transaction. The mark is a conditional
 * update on `fulfilled_at`, so any number of concurrent polls grant
 * once.
 *
 * What a reference buys is the product's decision, fixed when the
 * invoice is opened (`grant`) or, for one opened without it, asked of the
 * caller's `fulfil` at settlement. It is applied with the same writes a
 * plan grant and a Stripe credit purchase use.
 */

import { and, eq, gt, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";

import { recordAuditEvent } from "@intelligo-dev/audit";
import { db } from "@intelligo-dev/core/db";
import {
  payments,
  subscriptions,
  type Payment,
} from "@intelligo-dev/core/db/schema";
import { createLogger } from "@intelligo-dev/core/logger";
import { money, toMinor, type Money } from "@intelligo-dev/core/money";

import { getBillingSettings } from "./billing-settings";
import { BillingServiceError } from "./checkout";
import { creditPurchasedBalance } from "./credit-ledger";
import { invalidateFeatureCache } from "./features";
import {
  currentPaymentMode,
  getPaymentProviderFor,
  type CreatePaymentResult,
} from "./payment";
import { writePlanGrant } from "./plan-grant";

const log = createLogger("LocalPayments");

/**
 * How long past its expiry an invoice the provider still calls pending
 * is left alone before it is cancelled: room for a payment confirmed at
 * the last moment to reach the provider's status.
 */
export const LOCAL_INVOICE_EXPIRY_GRACE_MS = 15 * 60_000;

/**
 * What a paid invoice gives the workspace: a plan by slug, or credit. A
 * plan with `days` lapses that many days after it is granted (or after the
 * same plan's running grant ends); without, it has no end.
 */
export type LocalPaymentGrant =
  { plan: string; days?: number } | { credits: Money };

/**
 * What a reference sells for and what paying it grants — the product's
 * answer, looked up on the server when the invoice is opened.
 */
export type LocalPaymentOffer = {
  price: Money;
  grant: LocalPaymentGrant;
  /** The line the provider shows the buyer. */
  description?: string;
};

/** An invoice as the buyer's poll sees it; an expired invoice is `failed`. */
export type LocalPaymentStatus = "pending" | "paid" | "failed";

export type OpenLocalInvoiceInput = {
  workspaceId: string;
  /** The signed-in buyer, resolved from the session. */
  userId: string;
  /** What is being bought, in the product's words: a plan slug, a bundle id. */
  reference: string;
  /** The price, decided on the server. */
  price: Money;
  /** The line the provider shows the buyer; defaults to `reference`. */
  description?: string;
  /**
   * What paying grants, stored with the invoice so a change to the offer
   * between opening and payment changes neither. Without it, settlement
   * asks `fulfil`.
   */
  grant?: LocalPaymentGrant;
};

/**
 * Issue an invoice for `price` through the provider PAYMENT_MODE names
 * and record it as `pending`. The row is written first, as `opening`,
 * and its id is handed to the provider as `paymentId`; a provider that
 * refuses leaves the row `failed`. Returns the provider's invoice: its
 * id, and the QR code and app deeplinks the buyer pays with.
 *
 * A plan is not sold this way to a workspace a Stripe subscription
 * still bills: the subscription's next webhook would put its own plan
 * back over the one paid for.
 *
 * @throws {BillingServiceError} `invalid_bundle` for a price that is
 *   not positive; `subscription_active` for a plan offered to a
 *   workspace with a live Stripe subscription; whatever the provider
 *   throws when it refuses.
 */
export async function openLocalInvoice(
  input: OpenLocalInvoiceInput
): Promise<CreatePaymentResult> {
  const amountMinor = toMinor(input.price);
  if (amountMinor <= 0) {
    throw new BillingServiceError(
      "invalid_bundle",
      `A local invoice needs a positive price; "${input.reference}" is priced at ${amountMinor}.`
    );
  }

  if (input.grant && "plan" in input.grant) {
    const [billed] = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.workspaceId, input.workspaceId),
          isNotNull(subscriptions.stripeSubscriptionId),
          ne(subscriptions.status, "canceled")
        )
      )
      .limit(1);
    if (billed) {
      throw new BillingServiceError(
        "subscription_active",
        `Workspace ${input.workspaceId} is billed by a Stripe subscription; its plan changes through Stripe.`
      );
    }
  }

  const mode = currentPaymentMode();
  const provider = getPaymentProviderFor(mode);
  if (provider.currency && provider.currency !== input.price.currency) {
    throw new BillingServiceError(
      "currency_mismatch",
      `The ${mode} provider charges in ${provider.currency}; "${input.reference}" is priced in ${input.price.currency}.`
    );
  }

  const paymentId = crypto.randomUUID();
  await db.insert(payments).values({
    id: paymentId,
    provider: mode,
    workspaceId: input.workspaceId,
    userId: input.userId,
    reference: input.reference,
    amountMinor,
    currency: input.price.currency,
    status: "opening",
    grantTerms: input.grant ?? null,
  });

  let invoice: CreatePaymentResult;
  try {
    invoice = await provider.createPayment({
      amount: amountMinor,
      description: input.description ?? input.reference,
      userId: input.userId,
      planSlug: input.reference,
      paymentId,
    });
  } catch (error) {
    await db
      .update(payments)
      .set({ status: "failed" })
      .where(eq(payments.id, paymentId));
    throw error;
  }

  await db
    .update(payments)
    .set({
      invoiceId: invoice.invoiceId,
      expiresAt: invoice.expiresAt,
      status: "pending",
    })
    .where(eq(payments.id, paymentId));

  log.info("Local invoice opened", {
    workspaceId: input.workspaceId,
    invoiceId: invoice.invoiceId,
    provider: mode,
    reference: input.reference,
  });

  return invoice;
}

export type SettleLocalInvoiceInput = {
  invoiceId: string;
  /** The caller's workspace; an invoice of any other is not found. */
  workspaceId: string;
  /**
   * What the paid invoice grants, for an invoice opened without a
   * `grant`; one opened with it grants that, and `fulfil` is not called.
   * Called once the provider reports it paid and before anything is
   * written, so a throw leaves the invoice unfulfilled for the next
   * settle to retry.
   */
  fulfil: (payment: Payment) => LocalPaymentGrant | Promise<LocalPaymentGrant>;
  /**
   * Ask the provider again about an invoice already recorded failed, and
   * grant it if it is paid after all — for the provider's own callback,
   * which can follow a failed or expired status that turned out not to
   * be final.
   */
  recheckFailed?: boolean;
};

/**
 * Whether Postgres can hold `id` in a text column. It cannot hold the
 * NUL character, and a query naming one fails instead of matching
 * nothing, so such an id names no invoice.
 */
function storable(id: string): boolean {
  return !id.includes("\u0000");
}

/**
 * Ask the issuing provider about `invoiceId` and settle it: grant what
 * it bought when paid, mark it failed when the provider says it failed
 * or expired, and report `pending` otherwise. Settling an invoice that
 * was already fulfilled reports `paid` and grants nothing.
 *
 * @throws {BillingServiceError}
 *   `payment_not_found` when no invoice of `workspaceId` has the id;
 *   `payment_mismatch` when the provider reports a paid amount other
 *   than the invoice's price;
 *   `currency_mismatch` when credit is granted in a currency other than
 *   the deployment's or the workspace ledger's;
 *   `invalid_plan` when the granted plan has no row.
 *   Nothing is written in any of these cases.
 */
export async function settleLocalInvoice(
  input: SettleLocalInvoiceInput
): Promise<LocalPaymentStatus> {
  const [payment] = storable(input.invoiceId)
    ? await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.invoiceId, input.invoiceId),
            eq(payments.workspaceId, input.workspaceId)
          )
        )
        .limit(1)
    : [];
  if (!payment) {
    throw new BillingServiceError(
      "payment_not_found",
      "No invoice with that id belongs to this workspace."
    );
  }

  if (payment.fulfilledAt) return "paid";
  if (payment.status === "failed" && !input.recheckFailed) return "failed";

  const provider = getPaymentProviderFor(payment.provider);
  const check = await provider.checkPayment(input.invoiceId);

  const markFailed = async (providerStatus: string) => {
    await db
      .update(payments)
      .set({ status: "failed" })
      .where(and(eq(payments.id, payment.id), isNull(payments.fulfilledAt)));
    log.info("Local invoice failed", {
      workspaceId: payment.workspaceId,
      invoiceId: payment.invoiceId,
      providerStatus,
    });
    return "failed" as const;
  };

  // Rechecked and still not paid: it stays failed as it was.
  if (payment.status === "failed" && check.status !== "paid") return "failed";

  if (check.status === "failed" || check.status === "expired") {
    return markFailed(check.status);
  }

  if (check.status !== "paid") {
    const expiry = payment.expiresAt?.getTime();
    if (
      expiry === undefined ||
      Date.now() <= expiry + LOCAL_INVOICE_EXPIRY_GRACE_MS
    ) {
      return "pending";
    }
    // Past its expiry and still unpaid: withdrawn at the provider so it
    // cannot be paid after it is recorded failed.
    try {
      await provider.cancelPayment(input.invoiceId);
    } catch (error) {
      log.error("Cancelling an expired local invoice failed", {
        workspaceId: payment.workspaceId,
        invoiceId: payment.invoiceId,
        error,
      });
      return "pending";
    }
    return markFailed("cancelled after expiry");
  }

  if (check.amount !== payment.amountMinor) {
    log.error("Provider reports a paid amount other than the invoice's", {
      workspaceId: payment.workspaceId,
      invoiceId: payment.invoiceId,
      invoicedMinor: payment.amountMinor,
      reportedMinor: check.amount,
    });
    throw new BillingServiceError(
      "payment_mismatch",
      "The provider reports a different amount than was invoiced."
    );
  }

  const grant = payment.grantTerms
    ? storedGrant(payment.grantTerms)
    : await input.fulfil(payment);

  if ("credits" in grant) {
    const ledgerCurrency = (await getBillingSettings()).currency;
    if (grant.credits.currency !== ledgerCurrency) {
      throw currencyMismatch(payment, grant.credits.currency);
    }
  }

  const fulfilled = await db.transaction(async (tx) => {
    const claimed = await tx
      .update(payments)
      .set({ status: "paid", fulfilledAt: new Date() })
      .where(and(eq(payments.id, payment.id), isNull(payments.fulfilledAt)))
      .returning({ id: payments.id });
    if (claimed.length === 0) return false;

    if ("plan" in grant) {
      await writePlanGrant(tx, {
        workspaceId: payment.workspaceId,
        planSlug: grant.plan,
        days: grant.days,
        reason: `local payment ${payment.invoiceId}`,
        actorId: payment.userId,
      });
    } else if (
      !(await creditPurchasedBalance(tx, payment.workspaceId, grant.credits))
    ) {
      throw currencyMismatch(payment, grant.credits.currency);
    }
    return true;
  });

  if (fulfilled) {
    if ("plan" in grant) invalidateFeatureCache(payment.workspaceId);
    log.info("Local invoice paid and granted", {
      workspaceId: payment.workspaceId,
      invoiceId: payment.invoiceId,
      reference: payment.reference,
    });
    await recordAuditEvent({
      workspaceId: payment.workspaceId,
      actorId: payment.userId,
      actorKind: payment.userId ? "user" : "system",
      action: "billing.local_payment.granted",
      resourceKind: "payment",
      resourceId: payment.invoiceId,
      metadata: {
        reference: payment.reference,
        grant: "plan" in grant ? "plan" : "credits",
      },
    });
  }
  return "paid";
}

/** A grant as `grant_terms` holds it, its credit validated back into `Money`. */
function storedGrant(
  terms: NonNullable<Payment["grantTerms"]>
): LocalPaymentGrant {
  return "credits" in terms
    ? { credits: money(terms.credits.amount, terms.credits.currency) }
    : terms;
}

function currencyMismatch(payment: Payment, granted: string) {
  log.error("Local payment grants credit in another currency", {
    workspaceId: payment.workspaceId,
    invoiceId: payment.invoiceId,
    grantedCurrency: granted,
  });
  return new BillingServiceError(
    "currency_mismatch",
    `Credit in ${granted} cannot be added to this workspace's ledger.`
  );
}

export type SettlePendingLocalInvoicesInput = {
  fulfil: SettleLocalInvoiceInput["fulfil"];
  /**
   * Settle this invoice only, whichever workspace recorded it — a
   * provider's callback naming it by the provider's invoice id or by the
   * `paymentId` it was created with. The provider is still asked; nothing
   * the callback said is taken as payment.
   */
  invoiceId?: string;
  /** Skip invoices opened after this, which the buyer's tab is still polling. Default: a minute ago. */
  openedBefore?: Date;
  /**
   * Skip invoices opened before this. Default: none for an invoice with
   * a recorded expiry, which is settled until it is paid or cancelled;
   * a day for one without.
   */
  openedAfter?: Date;
  /**
   * At most this many invoices per run, picked at random so an invoice
   * that fails to settle every time cannot hold the others back. Default
   * 100.
   */
  limit?: number;
  /**
   * Start no settle after this many milliseconds, so a run fits its
   * route's time limit; the rest wait for the next run. Default 45 000.
   */
  deadlineMs?: number;
};

export type SettlePendingLocalInvoicesResult = Record<
  LocalPaymentStatus,
  number
> & {
  errors: string[];
  /** Invoices picked but left for the next run when the deadline passed. */
  deferred: number;
};

/**
 * Settle the invoices nobody is polling: a buyer who paid in their bank's
 * app and closed the tab is granted what they bought on the next run.
 * Every unfulfilled `pending` invoice in the window is settled with
 * `settleLocalInvoice` against the workspace that recorded it — asked of
 * its provider, granted once, cancelled and marked failed once past its
 * expiry. Run it from a
 * schedule (the `payment-poll` item's route does) and from a provider's
 * callback with `invoiceId`.
 */
export async function settlePendingLocalInvoices(
  input: SettlePendingLocalInvoicesInput
): Promise<SettlePendingLocalInvoicesResult> {
  if (input.invoiceId !== undefined && !storable(input.invoiceId)) {
    return { paid: 0, pending: 0, failed: 0, errors: [], deferred: 0 };
  }
  const now = Date.now();
  const unfulfilled = and(
    eq(payments.status, "pending"),
    isNull(payments.fulfilledAt)
  );
  // A callback names one invoice, which may already be recorded failed:
  // its provider is asked again.
  const where = input.invoiceId
    ? and(
        or(eq(payments.status, "pending"), eq(payments.status, "failed")),
        isNull(payments.fulfilledAt),
        or(
          eq(payments.invoiceId, input.invoiceId),
          eq(payments.id, input.invoiceId)
        )
      )
    : and(
        unfulfilled,
        lt(payments.createdAt, input.openedBefore ?? new Date(now - 60_000)),
        input.openedAfter
          ? gt(payments.createdAt, input.openedAfter)
          : or(
              isNotNull(payments.expiresAt),
              gt(payments.createdAt, new Date(now - 24 * 60 * 60_000))
            )
      );

  const found = await db
    .select({
      invoiceId: payments.invoiceId,
      workspaceId: payments.workspaceId,
    })
    .from(payments)
    .where(where)
    .orderBy(sql`random()`)
    .limit(input.limit ?? 100);
  const rows = found.filter(
    (row): row is { invoiceId: string; workspaceId: string } =>
      row.invoiceId !== null
  );

  const result: SettlePendingLocalInvoicesResult = {
    paid: 0,
    pending: 0,
    failed: 0,
    errors: [],
    deferred: 0,
  };
  const deadline = now + (input.deadlineMs ?? 45_000);
  for (const row of rows) {
    if (Date.now() >= deadline) {
      result.deferred++;
      continue;
    }
    try {
      const status = await settleLocalInvoice({
        invoiceId: row.invoiceId,
        workspaceId: row.workspaceId,
        fulfil: input.fulfil,
        recheckFailed: input.invoiceId !== undefined,
      });
      result[status]++;
    } catch (error) {
      const message = `${row.invoiceId}: ${error instanceof Error ? error.message : String(error)}`;
      result.errors.push(message);
      log.error("Settling a local invoice failed", {
        workspaceId: row.workspaceId,
        invoiceId: row.invoiceId,
        error: message,
      });
    }
  }
  return result;
}
