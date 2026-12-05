import {
  DEFAULT_MARGIN_BP,
  getModelPricing,
  providerCost,
} from "@intelligo-dev/executions/pricing";

/**
 * Unit economics of an AI SaaS idea, priced on the same registry this app
 * bills its own turns against. Pure: no model call, no database.
 */

export type EconomicsInput = {
  modelId: string;
  actionsPerUserMonth: number;
  inputTokensPerAction: number;
  outputTokensPerAction: number;
  /** Monthly price per seat, USD micros. 0 for a free tier. */
  pricePerSeatMicros: number;
  /** Margin over provider cost, as basis points of a multiplier. */
  marginBp?: number;
};

export type Economics =
  | {
      ok: true;
      modelId: string;
      modelName: string;
      /** USD micros. */
      costPerActionMicros: number;
      costPerUserMonthMicros: number;
      /** What metered credits would bill one customer a month at `marginBp`. */
      chargedPerUserMonthMicros: number;
      marginBp: number;
      /** (price − cost) / price, in basis points; null for a free tier. */
      grossMarginBp: number | null;
      /** Actions one seat's price pays for before it loses money. */
      breakEvenActions: number | null;
    }
  | { ok: false; reason: "unknown_model"; modelId: string };

const BP = 10_000;

export function computeUnitEconomics(input: EconomicsInput): Economics {
  const pricing = getModelPricing(input.modelId);
  if (!pricing) {
    return { ok: false, reason: "unknown_model", modelId: input.modelId };
  }
  const marginBp = input.marginBp ?? DEFAULT_MARGIN_BP;
  const actions = Math.max(0, Math.floor(input.actionsPerUserMonth));
  const perAction = providerCost(
    input.modelId,
    Math.max(0, input.inputTokensPerAction),
    Math.max(0, input.outputTokensPerAction)
  ).amount;
  // Priced as one month of tokens, not as actions × a rounded-up action,
  // so a cheap action's rounding does not compound a thousandfold.
  const perMonth = providerCost(
    input.modelId,
    Math.max(0, input.inputTokensPerAction) * actions,
    Math.max(0, input.outputTokensPerAction) * actions
  ).amount;
  const price = Math.max(0, Math.floor(input.pricePerSeatMicros));
  return {
    ok: true,
    modelId: pricing.id,
    modelName: pricing.displayName,
    costPerActionMicros: perAction,
    costPerUserMonthMicros: perMonth,
    chargedPerUserMonthMicros: Math.ceil((perMonth * marginBp) / BP),
    marginBp,
    grossMarginBp:
      price > 0 ? Math.round(((price - perMonth) * BP) / price) : null,
    breakEvenActions:
      price > 0 && perAction > 0 ? Math.floor(price / perAction) : null,
  };
}
