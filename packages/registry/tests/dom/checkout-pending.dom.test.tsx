/**
 * The page a customer lands on straight after paying, when the payment
 * provider has not finished the session yet. It asks again by itself,
 * a few times and further apart, and then stops and says where to look,
 * where it used to show a spinner that never changed until the customer
 * reloaded by hand.
 */

import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/checkout/messages/en.json";
import { CheckoutPending } from "../../base/checkout/components/checkout-pending";
import { renderItem } from "./render";
import { router } from "./stubs/navigation";

const show = () => renderItem(<CheckoutPending />, { checkout: en });

const elapse = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  router.refresh.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("CheckoutPending", () => {
  it("says the payment is being confirmed, where a screen reader hears it", () => {
    show();
    const status = screen.getByRole("status");
    expect(status.textContent).toContain(en.pending.title);
    expect(status.textContent).toContain(en.pending.description);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("asks the server again at two, four, eight and sixteen seconds", () => {
    show();
    const asked = () => router.refresh.mock.calls.length;

    elapse(1_999);
    expect(asked()).toBe(0);
    elapse(1);
    expect(asked()).toBe(1);
    elapse(4_000);
    expect(asked()).toBe(2);
    elapse(8_000);
    expect(asked()).toBe(3);
    elapse(16_000);
    expect(asked()).toBe(4);
  });

  it("stops asking after thirty seconds and says where to look", () => {
    show();
    elapse(30_000);
    const asked = router.refresh.mock.calls.length;

    expect(screen.getByRole("status").textContent).toContain(en.received.title);
    expect(screen.queryByText(en.pending.title)).toBeNull();
    expect(
      screen
        .getByText(en.actions.checkBillingSettings)
        .closest("a")
        ?.getAttribute("href")
    ).toBe("/settings/billing");

    elapse(120_000);
    expect(router.refresh.mock.calls.length).toBe(asked);
  });

  it("stops asking once the customer leaves the page", () => {
    const { unmount } = show();
    elapse(2_000);
    unmount();
    elapse(60_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
