/**
 * The QR payment dialog tells its caller once the payment is confirmed,
 * a moment after showing "paid", so the caller can close it and move
 * on. Closing the dialog first means the caller is not told.
 */

import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/payment-poll/messages/en.json";
import { renderItem } from "./render";

const actions = vi.hoisted(() => ({
  startLocalPayment: vi.fn(),
  pollLocalPayment: vi.fn(),
}));
vi.mock("@/actions/payment", () => actions);
vi.mock("@/lib/billing-config", () => ({ CURRENCY: "USD" }));
vi.mock("@/lib/payment-poll-config", () => ({
  paymentPollConfig: { pollIntervalMs: 3_000, timeoutMs: 300_000 },
}));

const { LocalPaymentModal } =
  await import("../../base/payment-poll/components/local-payment-modal");

const onPaid = vi.fn();

const dialog = (open: boolean) => (
  <LocalPaymentModal
    open={open}
    onClose={() => undefined}
    reference="pro"
    amount={29}
    label="Pro"
    onPaid={onPaid}
  />
);

/** The dialog with a button beside it that closes it, as a caller would. */
function Closable() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(false)}>
        close
      </button>
      {dialog(open)}
    </>
  );
}

const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  onPaid.mockReset();
  actions.startLocalPayment.mockResolvedValue({
    success: true,
    data: { invoiceId: "inv-1", qrCode: null, deeplinks: [] },
  });
  actions.pollLocalPayment.mockResolvedValue({ success: true, data: "paid" });
});
afterEach(() => vi.useRealTimers());

describe("LocalPaymentModal", () => {
  it("tells its caller once, shortly after the payment is confirmed", async () => {
    renderItem(dialog(true), { "payment-poll": en });
    await elapse(0);

    await elapse(3_000);
    expect(screen.getByText(en.state.paid)).toBeTruthy();
    expect(onPaid).not.toHaveBeenCalled();

    await elapse(1_200);
    expect(onPaid).toHaveBeenCalledTimes(1);

    await elapse(60_000);
    expect(onPaid).toHaveBeenCalledTimes(1);
  });

  it("does not tell a caller whose dialog was closed first", async () => {
    renderItem(<Closable />, { "payment-poll": en });
    await elapse(0);
    await elapse(3_000);

    // The open dialog hides the rest of the page from assistive
    // technology, the test's own button included.
    act(() =>
      screen.getByRole("button", { name: "close", hidden: true }).click()
    );
    await elapse(5_000);

    expect(onPaid).not.toHaveBeenCalled();
  });
});
