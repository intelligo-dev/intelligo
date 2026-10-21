import "server-only";

import { db } from "@intelligo-dev/core/db";
import { sql } from "drizzle-orm";

import { searchQuotaDaily } from "@/lib/db/schema";
import { utcDay } from "@/lib/budget";

/**
 * Grounded searches a day, across the deployment. Kept under the
 * provider's free daily allowance, so a search never adds a per-request
 * fee the token ledger cannot see.
 */
export function searchDailyLimit(): number {
  const value = Number(process.env.SEARCH_DAILY_LIMIT);
  return Number.isInteger(value) && value >= 0 ? value : 400;
}

/** Takes one search from today's allowance; false once it is spent. */
export async function takeSearch(): Promise<boolean> {
  const limit = searchDailyLimit();
  if (limit === 0) return false;
  const rows = await db
    .insert(searchQuotaDaily)
    .values({ day: utcDay(), count: 1 })
    .onConflictDoUpdate({
      target: searchQuotaDaily.day,
      set: { count: sql`${searchQuotaDaily.count} + 1` },
      setWhere: sql`${searchQuotaDaily.count} < ${limit}`,
    })
    .returning({ count: searchQuotaDaily.count });
  return rows.length > 0;
}
