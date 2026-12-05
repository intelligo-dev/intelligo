/**
 * What a summary costs and how long a text it takes. Read by the form,
 * to say the price before the work is started, and by the job that
 * charges it, so the two cannot disagree.
 *
 * A summary is priced by the pages of the text it reads, not by the
 * model's tokens: the price is known when the work is asked for, held
 * when the job starts, and charged when the summary is saved. Change
 * the numbers here to change what the feature costs.
 */

import { fromMajor, multiply } from "@intelligo-dev/core/money";

import { CURRENCY } from "@/lib/billing-config";
import type { MoneyLike } from "@/lib/format-money";

/** How many characters count as one page. */
export const SUMMARY_PAGE_CHARS = 3_000;

/** The longest text a summary takes. */
export const SUMMARY_MAX_CHARS = 150_000;

/** The longest title a text is given. */
export const SUMMARY_TITLE_MAX_CHARS = 120;

/** What one page costs, in the currency the deployment bills in. */
export const SUMMARY_PRICE_PER_PAGE = fromMajor(0.02, CURRENCY);

/** A text's length in pages: every started page counts, and there is at least one. */
export function summaryPages(text: string): number {
  return Math.max(1, Math.ceil(text.length / SUMMARY_PAGE_CHARS));
}

/** What a summary of that many pages costs. */
export function summaryPrice(pages: number): MoneyLike {
  const price = multiply(SUMMARY_PRICE_PER_PAGE, pages);
  return { amount: price.amount, currency: price.currency };
}
