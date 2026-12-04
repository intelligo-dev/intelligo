/**
 * What a usage record's own rate says it should have charged: the
 * figure the console compares the recorded charge against.
 */

import { describe, expect, it } from "vitest";

import { currency, money } from "@intelligo-dev/core/money";

import { expectedChargeFor } from "./usage-audit";

const rate = {
  currency: currency("MNT"),
  usdRateMicros: 3_450_000_000,
  marginBp: 40_000,
};
const providerCost = money(1_000, "USD");

describe("expectedChargeFor", () => {
  it("applies the recorded rate to a token charge", () => {
    const expected = expectedChargeFor({
      type: "ai_tokens",
      billTo: null,
      providerCost,
      rate,
    });
    expect(expected?.currency).toBe("MNT");
    expect(expected?.amount).toBeGreaterThan(0);
  });

  it("expects nothing charged for work the platform paid for, whatever it cost", () => {
    for (const type of ["ai_tokens", "fixed_charge"]) {
      expect(
        expectedChargeFor({ type, billTo: "platform", providerCost, rate })
      ).toEqual(money(0, "MNT"));
    }
  });

  it("has no expectation for a fixed charge, a credit, or a record with no rate", () => {
    expect(
      expectedChargeFor({
        type: "fixed_charge",
        billTo: null,
        providerCost,
        rate,
      })
    ).toBeNull();
    expect(
      expectedChargeFor({ type: "credit", billTo: null, providerCost, rate })
    ).toBeNull();
    expect(
      expectedChargeFor({
        type: "ai_tokens",
        billTo: null,
        providerCost,
        rate: null,
      })
    ).toBeNull();
    expect(
      expectedChargeFor({
        type: "ai_tokens",
        billTo: "platform",
        providerCost,
        rate: null,
      })
    ).toBeNull();
  });

  it("has none for a record whose own snapshot is not a valid rate", () => {
    expect(
      expectedChargeFor({
        type: "ai_tokens",
        billTo: null,
        providerCost,
        // A USD row with a conversion.
        rate: {
          currency: currency("USD"),
          usdRateMicros: 2_000_000,
          marginBp: 0,
        },
      })
    ).toBeNull();
  });
});
