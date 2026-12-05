/**
 * A refunded or disputed credit purchase against a real database: the
 * refunded share of the grant leaves the balance, never below zero, a
 * redelivered event takes nothing more, partial refunds add up to the
 * grant and no further, and a purchase refunded before it was granted
 * is never granted. Stripe is mocked.
 *
 * Runs against a real database when TEST_PG_URL is set. DATABASE_URL
 * must point at the same database.
 */

import type Stripe from "stripe";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Client } from "pg";

const stripe = vi.hoisted(() => ({
  sessionsList: vi.fn(),
  chargesRetrieve: vi.fn(),
  chargesList: vi.fn(),
}));

vi.mock("../stripe", () => ({
  getStripe: () => ({
    checkout: { sessions: { list: stripe.sessionsList } },
    charges: { retrieve: stripe.chargesRetrieve, list: stripe.chargesList },
  }),
}));

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

const WORKSPACE = `ws_credit_reversal_${Date.now()}`;
const PURCHASE = `purchase_${WORKSPACE}`;
const INTENT = `pi_${WORKSPACE}`;
const GRANTED = 40_000_000;

d("credit purchase reversal (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  let handlers: typeof import("../webhook-handlers");
  let currency: string;

  const balance = async () =>
    (
      await client.query<{ balance: string; purchased: string }>(
        `SELECT balance_micros AS balance, total_purchased_micros AS purchased
           FROM credit_balances WHERE workspace_id = $1`,
        [WORKSPACE]
      )
    ).rows[0];
  const purchaseStatus = async () =>
    (
      await client.query<{ status: string }>(
        `SELECT status FROM credit_purchases WHERE id = $1`,
        [PURCHASE]
      )
    ).rows[0]?.status;

  const charge = (refunded: number, over: Record<string, unknown> = {}) =>
    ({
      id: `ch_${WORKSPACE}`,
      amount: 3500,
      amount_refunded: refunded,
      refunded: refunded >= 3500,
      payment_intent: INTENT,
      ...over,
    }) as unknown as Stripe.Charge;

  beforeAll(async () => {
    await client.connect();
    handlers = await import("../webhook-handlers");
    const settings = await import("../billing-settings");
    currency = (await settings.getBillingSettings()).currency;
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    stripe.sessionsList.mockResolvedValue({ data: [] });
    stripe.chargesList.mockResolvedValue({ data: [] });
    await client.query(`DELETE FROM organization WHERE id = $1`, [WORKSPACE]);
    await client.query(
      `INSERT INTO organization (id, name, slug) VALUES ($1, 'Reversal', $1)`,
      [WORKSPACE]
    );
    await client.query(
      `INSERT INTO credit_purchases (id, workspace_id, granted_micros, granted_currency, stripe_payment_intent_id, stripe_checkout_session_id, status)
       VALUES ($1, $2, $3, $4, $5, 'cs_1', 'completed')`,
      [PURCHASE, WORKSPACE, GRANTED, currency, INTENT]
    );
    await client.query(
      `INSERT INTO credit_balances (id, workspace_id, balance_micros, total_purchased_micros, currency)
       VALUES ($1, $1, $2, $2, $3)`,
      [WORKSPACE, GRANTED, currency]
    );
  });

  afterAll(async () => {
    await client.query(`DELETE FROM organization WHERE id = $1`, [WORKSPACE]);
    await client.end();
  });

  it("takes a fully refunded purchase's credit back once, however often the event arrives", async () => {
    await handlers.handleChargeRefunded(charge(3500));
    await handlers.handleChargeRefunded(charge(3500));

    expect(await balance()).toEqual({ balance: "0", purchased: "0" });
    expect(await purchaseStatus()).toBe("refunded");
  });

  it("takes back each partial refund's share, up to the grant", async () => {
    await handlers.handleChargeRefunded(charge(1750));
    expect(await balance()).toMatchObject({ balance: String(GRANTED / 2) });
    expect(await purchaseStatus()).toBe("completed");

    await handlers.handleChargeRefunded(charge(1750));
    expect(await balance()).toMatchObject({ balance: String(GRANTED / 2) });

    await handlers.handleChargeRefunded(charge(3500));
    expect(await balance()).toMatchObject({ balance: "0" });
    expect(await purchaseStatus()).toBe("refunded");
  });

  it("never takes the balance below zero when the credit was already spent", async () => {
    await client.query(
      `UPDATE credit_balances SET balance_micros = 10000000 WHERE workspace_id = $1`,
      [WORKSPACE]
    );
    await handlers.handleChargeRefunded(charge(3500));
    expect(await balance()).toEqual({ balance: "0", purchased: "0" });
  });

  it("takes the disputed share back and never more than the grant after a refund", async () => {
    stripe.chargesRetrieve.mockResolvedValue(charge(0));
    await handlers.handleChargeRefunded(charge(1750));
    await handlers.handleChargeDisputeCreated({
      id: `dp_${WORKSPACE}`,
      amount: 3500,
      charge: `ch_${WORKSPACE}`,
      payment_intent: INTENT,
    } as unknown as Stripe.Dispute);

    expect(await balance()).toMatchObject({ balance: "0" });
    expect(await purchaseStatus()).toBe("disputed");
    const { rows } = await client.query<{ total: string }>(
      `SELECT sum(charged_micros) AS total FROM usage_records
        WHERE workspace_id = $1 AND type = 'credit'`,
      [WORKSPACE]
    );
    expect(Number(rows[0]!.total)).toBe(GRANTED);
  });

  describe("a dispute that is closed", () => {
    const dispute = (status: string, amount = 3500) =>
      ({
        id: `dp_${WORKSPACE}`,
        amount,
        status,
        charge: `ch_${WORKSPACE}`,
        payment_intent: INTENT,
      }) as unknown as Stripe.Dispute;

    beforeEach(() => {
      stripe.chargesRetrieve.mockResolvedValue(charge(0));
    });

    it("gives the credit back when the dispute is won, once", async () => {
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));
      expect(await balance()).toEqual({ balance: "0", purchased: "0" });

      await handlers.handleChargeDisputeClosed(dispute("won"));
      await handlers.handleChargeDisputeClosed(dispute("won"));

      expect(await balance()).toEqual({
        balance: String(GRANTED),
        purchased: String(GRANTED),
      });
      expect(await purchaseStatus()).toBe("completed");
    });

    it("gives back what was taken, not what had already been spent", async () => {
      await client.query(
        `UPDATE credit_balances SET balance_micros = 10000000 WHERE workspace_id = $1`,
        [WORKSPACE]
      );
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));
      await handlers.handleChargeDisputeClosed(dispute("won"));

      expect(await balance()).toEqual({
        balance: "10000000",
        purchased: String(GRANTED),
      });
    });

    it("keeps the credit when the dispute is lost", async () => {
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));
      await handlers.handleChargeDisputeClosed(dispute("lost"));

      expect(await balance()).toEqual({ balance: "0", purchased: "0" });
      expect(await purchaseStatus()).toBe("disputed");
    });

    it("leaves a refund taken back when the dispute over the rest is won", async () => {
      await handlers.handleChargeRefunded(charge(1750));
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));
      await handlers.handleChargeDisputeClosed(dispute("won"));

      expect(await balance()).toMatchObject({ balance: String(GRANTED / 2) });
      expect(await purchaseStatus()).toBe("completed");
    });

    it("takes nothing when the opening arrives after the dispute was won", async () => {
      await handlers.handleChargeDisputeClosed(dispute("won"));
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));

      expect(await balance()).toMatchObject({ balance: String(GRANTED) });
      expect(await purchaseStatus()).toBe("completed");
    });

    it("takes nothing more when the opening is delivered again after the win", async () => {
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));
      await handlers.handleChargeDisputeClosed(dispute("won"));
      await handlers.handleChargeDisputeCreated(dispute("needs_response"));

      expect(await balance()).toMatchObject({ balance: String(GRANTED) });
      expect(await purchaseStatus()).toBe("completed");
    });
  });

  it("finds a purchase recorded without its payment intent through its checkout session", async () => {
    await client.query(
      `UPDATE credit_purchases SET stripe_payment_intent_id = NULL WHERE id = $1`,
      [PURCHASE]
    );
    stripe.sessionsList.mockResolvedValue({ data: [{ id: "cs_1" }] });
    await handlers.handleChargeRefunded(charge(3500));
    expect(await balance()).toMatchObject({ balance: "0" });
  });

  it("never grants a purchase refunded before its payment was confirmed", async () => {
    await client.query(
      `UPDATE credit_purchases SET status = 'pending' WHERE id = $1`,
      [PURCHASE]
    );
    await handlers.handleChargeRefunded(charge(3500));
    expect(await purchaseStatus()).toBe("refunded");

    await handlers.handleCheckoutAsyncPaymentSucceeded({
      id: "cs_1",
      mode: "payment",
      payment_status: "paid",
      payment_intent: INTENT,
      metadata: { workspaceId: WORKSPACE, purchaseId: PURCHASE },
    } as unknown as Stripe.Checkout.Session);
    expect(await purchaseStatus()).toBe("refunded");
    expect(await balance()).toMatchObject({ balance: String(GRANTED) });
  });

  describe("a partial refund handled before the purchase is granted", () => {
    const paid = {
      id: "cs_1",
      mode: "payment",
      payment_status: "paid",
      payment_intent: INTENT,
      metadata: { workspaceId: WORKSPACE, purchaseId: PURCHASE },
    } as unknown as Stripe.Checkout.Session;

    beforeEach(async () => {
      await client.query(
        `UPDATE credit_purchases SET status = 'pending' WHERE id = $1`,
        [PURCHASE]
      );
      await client.query(
        `UPDATE credit_balances SET balance_micros = 0, total_purchased_micros = 0
          WHERE workspace_id = $1`,
        [WORKSPACE]
      );
      stripe.chargesList.mockResolvedValue({ data: [charge(1400)] });
    });

    it("is taken back once the grant lands", async () => {
      await handlers.handleChargeRefunded(charge(1400));
      expect(await purchaseStatus()).toBe("pending");

      await handlers.handleCheckoutCompleted(paid);
      await handlers.handleCheckoutCompleted(paid);

      const kept = GRANTED - Math.floor((GRANTED * 1400) / 3500);
      expect(await purchaseStatus()).toBe("completed");
      expect(await balance()).toEqual({
        balance: String(kept),
        purchased: String(kept),
      });
    });

    // Pins "never twice" when both paths reverse the refund; the order in
    // which they run is not controlled, so the case above pins the ordering.
    it("is never taken back twice when the refund and the grant race", async () => {
      await Promise.all([
        handlers.handleChargeRefunded(charge(1400)),
        handlers.handleCheckoutCompleted(paid),
        handlers.handleChargeRefunded(charge(1400)),
      ]);

      const kept = GRANTED - Math.floor((GRANTED * 1400) / 3500);
      expect(await balance()).toMatchObject({ balance: String(kept) });
      const { rows } = await client.query<{ n: string; total: string }>(
        `SELECT count(*) AS n, sum(charged_micros) AS total FROM usage_records
          WHERE workspace_id = $1 AND type = 'credit'`,
        [WORKSPACE]
      );
      expect(rows[0]).toEqual({ n: "1", total: String(GRANTED - kept) });
    });
  });

  it("ignores a refunded charge that bought no credit", async () => {
    await handlers.handleChargeRefunded(
      charge(3500, { payment_intent: "pi_subscription_invoice" })
    );
    expect(await balance()).toMatchObject({ balance: String(GRANTED) });
  });
});
