/**
 * The charge a usage record's own snapshot says it should carry, for
 * the console's ledger to set beside the charge it does carry.
 */

import { money, type Money } from "@intelligo-dev/core/money";
import { applyRate, type BillingRate } from "@intelligo-dev/executions/pricing";

/**
 * What the recorded rate applied to the recorded cost gives. Work the
 * platform paid for is expected to have charged nothing. Null for a
 * record not priced from a provider's cost (a fixed charge, a credit),
 * and for one with no rate or a rate that is not valid.
 */
export function expectedChargeFor(record: {
  type: string;
  billTo: string | null;
  providerCost: Money;
  rate: BillingRate | null;
}): Money | null {
  if (!record.rate) return null;
  if (record.billTo === "platform") return money(0, record.rate.currency);
  if (record.type !== "ai_tokens") return null;
  try {
    return applyRate(record.providerCost, record.rate);
  } catch {
    // A record whose own snapshot is not a valid rate (a USD row with a
    // conversion) is itself the finding; it has no expected charge to
    // compare against.
    return null;
  }
}
