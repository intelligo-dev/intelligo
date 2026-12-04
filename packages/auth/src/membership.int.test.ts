/**
 * The one read behind every workspace guard, against a real database:
 * which workspace a user acts in, and as what.
 *
 * Runs when TEST_PG_URL is set, with DATABASE_URL pointing at the same
 * database.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";

const d = process.env.TEST_PG_URL ? describe : describe.skip;

d("findMembership (integration)", () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const userId = `mship-user-${suffix}`;
  const strangerId = `mship-stranger-${suffix}`;
  const firstId = `mship-first-${suffix}`;
  const secondId = `mship-second-${suffix}`;
  const foreignId = `mship-foreign-${suffix}`;

  let query: (statement: SQL) => Promise<Record<string, unknown>[]>;
  let findMembership: typeof import("./membership").findMembership;

  beforeAll(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    ({ findMembership } = await import("./membership"));
    query = async (statement) =>
      (await db.execute(statement)).rows as Record<string, unknown>[];

    for (const id of [userId, strangerId]) {
      await query(
        sql`INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
            VALUES (${id}, 'Membership IT', ${`${id}@example.test`}, true, now(), now())`
      );
    }
    for (const id of [firstId, secondId, foreignId]) {
      await query(
        sql`INSERT INTO organization (id, name, slug, logo, created_at, updated_at)
            VALUES (${id}, ${`Name of ${id}`}, ${id}, null, now(), now())`
      );
    }
    await query(
      sql`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES
            (${`m-first-${suffix}`}, ${firstId}, ${userId}, 'owner', now() - interval '2 days'),
            (${`m-second-${suffix}`}, ${secondId}, ${userId}, 'member', now() - interval '1 day'),
            (${`m-foreign-${suffix}`}, ${foreignId}, ${strangerId}, 'owner', now())`
    );
  });

  afterAll(async () => {
    await query(
      sql`DELETE FROM organization WHERE id IN (${firstId}, ${secondId}, ${foreignId})`
    );
    await query(sql`DELETE FROM users WHERE id IN (${userId}, ${strangerId})`);
  });

  it("returns the preferred workspace when the user belongs to it", async () => {
    const found = await findMembership(userId, { prefer: secondId });

    expect(found).toEqual({
      workspace: {
        id: secondId,
        name: `Name of ${secondId}`,
        slug: secondId,
        logo: null,
      },
      membership: { id: `m-second-${suffix}`, role: "member" },
    });
  });

  it("falls back to the workspace joined first when the preferred one does not admit the user", async () => {
    for (const prefer of [foreignId, "no-such-workspace", null, undefined]) {
      const found = await findMembership(userId, { prefer });
      expect(found?.workspace.id).toBe(firstId);
      expect(found?.membership.role).toBe("owner");
    }
  });

  it("returns only the named workspace when one is required, and nothing for a stranger's", async () => {
    expect(
      (await findMembership(userId, { only: secondId }))?.workspace.id
    ).toBe(secondId);
    expect(await findMembership(userId, { only: foreignId })).toBeNull();
  });

  it("returns nothing for a user with no workspace", async () => {
    await query(sql`DELETE FROM member WHERE user_id = ${strangerId}`);
    expect(await findMembership(strangerId)).toBeNull();
  });
});
