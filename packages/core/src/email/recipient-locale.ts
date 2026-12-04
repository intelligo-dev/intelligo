/**
 * The language an email's recipient chose, for a product that writes
 * the framework's emails in more than one: `users.preferred_language`
 * of the account the address belongs to. Null for an address with no
 * account (someone being invited), for an email to several people, and
 * for a deleted account.
 */

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "../db";
import { users } from "../db/schema";

export async function recipientLocale(
  to: string | string[]
): Promise<string | null> {
  const address = Array.isArray(to) ? (to.length === 1 ? to[0] : null) : to;
  if (!address) return null;
  const [row] = await db
    .select({ locale: users.preferredLanguage })
    .from(users)
    .where(
      and(
        eq(sql`lower(${users.email})`, address.trim().toLowerCase()),
        isNull(users.deletedAt)
      )
    )
    .limit(1);
  return row?.locale ?? null;
}
