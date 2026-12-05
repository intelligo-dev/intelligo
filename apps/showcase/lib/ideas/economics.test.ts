import { beforeAll, describe, expect, it } from "vitest";
import { registerModels } from "@intelligo-dev/executions/pricing";

import { MODELS, PARTNER_MODEL_ID } from "@/lib/models";

import { computeUnitEconomics } from "./economics";

beforeAll(() => registerModels(MODELS));

const base = {
  modelId: PARTNER_MODEL_ID,
  actionsPerUserMonth: 300,
  inputTokensPerAction: 4_000,
  outputTokensPerAction: 800,
  pricePerSeatMicros: 20_000_000,
};

describe("computeUnitEconomics", () => {
  it("prices a month of actions on the registered rates", () => {
    const result = computeUnitEconomics(base);
    if (!result.ok) throw new Error("expected a price");
    // 4,000 × $0.10/M + 800 × $0.50/M = $0.0008 an action.
    expect(result.costPerActionMicros).toBe(800);
    // 300 actions: 1.2M in, 240k out = $0.12 + $0.12.
    expect(result.costPerUserMonthMicros).toBe(240_000);
    // 4× margin.
    expect(result.chargedPerUserMonthMicros).toBe(960_000);
    // ($20 − $0.24) / $20.
    expect(result.grossMarginBp).toBe(9_880);
    expect(result.breakEvenActions).toBe(25_000);
  });

  it("honours a margin the caller names", () => {
    const result = computeUnitEconomics({ ...base, marginBp: 20_000 });
    if (!result.ok) throw new Error("expected a price");
    expect(result.chargedPerUserMonthMicros).toBe(480_000);
  });

  it("has no margin or break-even for a free tier", () => {
    const result = computeUnitEconomics({ ...base, pricePerSeatMicros: 0 });
    if (!result.ok) throw new Error("expected a price");
    expect(result.grossMarginBp).toBeNull();
    expect(result.breakEvenActions).toBeNull();
  });

  it("goes negative when the seat costs more to serve than it pays", () => {
    const result = computeUnitEconomics({
      ...base,
      actionsPerUserMonth: 100_000,
      pricePerSeatMicros: 5_000_000,
    });
    if (!result.ok) throw new Error("expected a price");
    expect(result.grossMarginBp).toBeLessThan(0);
  });

  it("refuses to guess the price of an unregistered model", () => {
    expect(
      computeUnitEconomics({ ...base, modelId: "acme/unknown-1" })
    ).toEqual({
      ok: false,
      reason: "unknown_model",
      modelId: "acme/unknown-1",
    });
  });

  it("clamps negative inputs to zero", () => {
    const result = computeUnitEconomics({
      ...base,
      actionsPerUserMonth: -5,
      inputTokensPerAction: -1,
      outputTokensPerAction: -1,
    });
    if (!result.ok) throw new Error("expected a price");
    expect(result.costPerUserMonthMicros).toBe(0);
    expect(result.breakEvenActions).toBeNull();
  });
});
