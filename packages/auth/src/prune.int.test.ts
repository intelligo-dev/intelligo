/**
 * Pruning what authentication leaves behind, against a real database:
 * sessions and verification tokens long past their expiry go; anything
 * still valid, or only just expired, stays.
 *
 * Runs when TEST_PG_URL is set, with DATABASE_URL pointing at the same
 * database.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";

const d = process.env.TEST_PG_URL ? describe : describe.skip;

d("pruneExpiredAuthRows (integration)", () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const userId = `prune-user-${suffix}`;
  const id = (name: string) => `prune-${name}-${suffix}`;

  let query: (statement: SQL) => Promise<Record<string, unknown>[]>;
  let pruneExpiredAuthRows: typeof import("./prune").pruneExpiredAuthRows;

  const remaining = async (table: "sessions" | "verifications") =>
    (
      await query(
        table === "sessions"
          ? sql`SELECT id FROM sessions WHERE id LIKE ${`prune-%-${suffix}`} ORDER BY id`
          : sql`SELECT id FROM verifications WHERE id LIKE ${`prune-%-${suffix}`} ORDER BY id`
      )
    ).map((row) => row.id);

  beforeAll(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    ({ pruneExpiredAuthRows } = await import("./prune"));
    query = async (statement) =>
      (await db.execute(statement)).rows as Record<string, unknown>[];

    await query(
      sql`INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
          VALUES (${userId}, 'Prune IT', ${`${userId}@example.test`}, true, now(), now())`
    );
    for (const [name, expires] of [
      ["s-live", sql`now() + interval '5 days'`],
      ["s-recent", sql`now() - interval '2 days'`],
      ["s-old", sql`now() - interval '30 days'`],
    ] as const) {
      await query(
        sql`INSERT INTO sessions (id, user_id, token, expires_at, created_at, updated_at)
            VALUES (${id(name)}, ${userId}, ${id(name)}, ${expires}, now(), now())`
      );
    }
    for (const [name, expires] of [
      ["v-live", sql`now() + interval '1 hour'`],
      ["v-recent", sql`now() - interval '2 days'`],
      ["v-old", sql`now() - interval '30 days'`],
    ] as const) {
      await query(
        sql`INSERT INTO verifications (id, identifier, value, expires_at, created_at, updated_at)
            VALUES (${id(name)}, ${id(name)}, 'x', ${expires}, now(), now())`
      );
    }
  });

  afterAll(async () => {
    await query(sql`DELETE FROM users WHERE id = ${userId}`);
    await query(
      sql`DELETE FROM verifications WHERE id LIKE ${`prune-%-${suffix}`}`
    );
  });

  it("deletes what expired more than a week ago, and counts it", async () => {
    const pruned = await pruneExpiredAuthRows();

    // Other suites' rows may be old enough too; this one's are among them.
    expect(pruned.sessions).toBeGreaterThanOrEqual(1);
    expect(pruned.verifications).toBeGreaterThanOrEqual(1);
    expect(await remaining("sessions")).toEqual([id("s-live"), id("s-recent")]);
    expect(await remaining("verifications")).toEqual([
      id("v-live"),
      id("v-recent"),
    ]);
  });

  it("deletes what only just expired when told to keep nothing", async () => {
    await pruneExpiredAuthRows({ expiredForMs: 0 });

    // A session or a token that is still valid is never touched.
    expect(await remaining("sessions")).toEqual([id("s-live")]);
    expect(await remaining("verifications")).toEqual([id("v-live")]);
  });

  it("refuses a negative age, which would reach rows that are still valid", async () => {
    await expect(pruneExpiredAuthRows({ expiredForMs: -1 })).rejects.toThrow(
      /expiredForMs/
    );
    expect(await remaining("sessions")).toEqual([id("s-live")]);
  });
});
