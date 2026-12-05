/**
 * The page after checkout, for a session that cannot be read: a
 * mistyped or stale link, a session of another workspace, or the
 * payment provider not answering. Nothing says a payment was made, so
 * the page does not say one succeeded, and the operator has a log line.
 */

import { render, screen } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/checkout/messages/en.json";

const mocks = vi.hoisted(() => ({
  getCheckoutSession: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace: "checkout") =>
    createTranslator({ locale: "en", messages: { checkout: en }, namespace }),
}));
vi.mock("@intelligo-dev/auth", () => ({
  requireWorkspace: async () => ({ workspace: { id: "w-1" } }),
}));
vi.mock("@intelligo-dev/billing", () => ({
  getCheckoutSession: mocks.getCheckoutSession,
}));
vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: mocks.logError,
  }),
}));

import CheckoutSuccessPage from "../../base/checkout/success-page";

const show = async () =>
  render(
    await CheckoutSuccessPage({
      searchParams: Promise.resolve({ session_id: "cs_unknown" }),
    })
  );

beforeEach(() => {
  mocks.getCheckoutSession.mockReset();
  mocks.logError.mockReset();
});

describe("the checkout success page, for a session it cannot read", () => {
  beforeEach(() => {
    mocks.getCheckoutSession.mockRejectedValue(new Error("session_not_found"));
  });

  it("does not say a payment succeeded", async () => {
    const { container } = await show();

    expect(screen.getByText(en.fallback.title)).toBeTruthy();
    expect(container.textContent).not.toMatch(/thank you/i);
    expect(container.textContent).not.toMatch(/is being processed/i);
    expect(container.querySelector(".text-success")).toBeNull();
  });

  it("points at billing settings, where a payment that was made shows", async () => {
    await show();
    expect(
      screen
        .getByText(en.actions.viewBillingSettings)
        .closest("a")
        ?.getAttribute("href")
    ).toBe("/settings/billing");
  });

  it("leaves the operator a log line with the session and the workspace", async () => {
    await show();
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ sessionId: "cs_unknown", workspaceId: "w-1" })
    );
  });
});
