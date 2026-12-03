/**
 * Memories through the service, against a real Postgres: what a product
 * stores about a person can be listed and deleted by that person, in
 * their workspace and nobody else's, and each change is in the audit
 * trail. Runs only when DATABASE_URL is set.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const DATABASE_URL = process.env.DATABASE_URL;
const d = DATABASE_URL ? describe : describe.skip;

d("identity memories (integration)", () => {
  const client = new Client({ connectionString: DATABASE_URL });
  const suffix = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const workspaceId = `memory-it-ws-${suffix}`;
  const otherWorkspaceId = `memory-it-ws-other-${suffix}`;
  const userId = `memory-it-user-${suffix}`;
  const otherUserId = `memory-it-user-other-${suffix}`;
  const actor = { workspaceId, userId };
  const stranger = { workspaceId, userId: otherUserId };
  const elsewhere = { workspaceId: otherWorkspaceId, userId };

  let memories: typeof import("./memories");
  let service: typeof import("./service");
  let isIdentityServiceError: typeof import("./errors").isIdentityServiceError;

  beforeAll(async () => {
    memories = await import("./memories");
    service = await import("./service");
    ({ isIdentityServiceError } = await import("./errors"));
    await client.connect();
    for (const id of [workspaceId, otherWorkspaceId]) {
      await client.query(
        `INSERT INTO organization (id, name, slug, created_at, updated_at)
         VALUES ($1, 'Memory IT WS', $1, now(), now())`,
        [id]
      );
    }
    for (const id of [userId, otherUserId]) {
      await client.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Memory IT', $2, true, now(), now())`,
        [id, `${id}@example.test`]
      );
    }
  });

  afterAll(async () => {
    // The audit trail is append-only; its rows go with the workspace.
    await client.query(`DELETE FROM organization WHERE id = ANY($1)`, [
      [workspaceId, otherWorkspaceId],
    ]);
    await client.query(`DELETE FROM users WHERE id = ANY($1)`, [
      [userId, otherUserId],
    ]);
    await client.end();
  });

  const code = async (call: Promise<unknown>) => {
    const error = await call.catch((e: unknown) => e);
    return isIdentityServiceError(error) ? error.code : error;
  };

  it("stores a memory for the actor and audits it, without the text in the trail", async () => {
    const memory = await memories.recordMemory(actor, {
      kind: "decision",
      content: "Chose the evening course.",
      importance: 8,
      sourceProduct: "advisor",
    });

    expect(memory).toMatchObject({
      userId,
      workspaceId,
      kind: "decision",
      content: "Chose the evening course.",
      importance: 8,
      sourceProduct: "advisor",
    });
    const trail = await service.getAuditTrail(actor);
    expect(trail[0]).toMatchObject({
      targetKind: "memory",
      targetId: memory.id,
      action: "create",
      actorKind: "agent",
      afterValue: { kind: "decision", importance: 8 },
    });
  });

  it("lists the actor's own memories, the most important first, and nobody else's", async () => {
    await memories.recordMemory(actor, {
      kind: "insight",
      content: "Prefers short answers.",
      importance: 3,
    });
    await memories.recordMemory(stranger, {
      kind: "insight",
      content: "Someone else's.",
    });
    await memories.recordMemory(elsewhere, {
      kind: "insight",
      content: "Mine, in another workspace.",
    });

    const mine = await memories.listMemories(actor);

    expect(mine.map((m) => m.content)).toEqual([
      "Chose the evening course.",
      "Prefers short answers.",
    ]);
    expect(
      await memories.listMemories(actor, { kind: "insight" })
    ).toHaveLength(1);
  });

  it("deletes the actor's memory, audited as the user's request", async () => {
    const [first] = await memories.listMemories(actor);

    await memories.deleteMemory(actor, first!.id);

    expect((await memories.listMemories(actor)).map((m) => m.id)).not.toContain(
      first!.id
    );
    const trail = await service.getAuditTrail(actor);
    expect(trail[0]).toMatchObject({
      targetKind: "memory",
      targetId: first!.id,
      action: "delete",
      actorKind: "user",
      actorId: userId,
    });
  });

  it("answers not_found for another user's memory and another workspace's, and deletes neither", async () => {
    const [theirs] = await memories.listMemories(stranger);
    const [mineElsewhere] = await memories.listMemories(elsewhere);

    expect(await code(memories.deleteMemory(actor, theirs!.id))).toBe(
      "not_found"
    );
    expect(await code(memories.deleteMemory(actor, mineElsewhere!.id))).toBe(
      "not_found"
    );
    expect(await code(memories.deleteMemory(actor, "no-such-memory"))).toBe(
      "not_found"
    );
    expect(await memories.listMemories(stranger)).toHaveLength(1);
    expect(await memories.listMemories(elsewhere)).toHaveLength(1);
  });

  it("refuses a memory with no text, an unknown kind or an importance that is not 1 to 10", async () => {
    const record = (input: Record<string, unknown>) =>
      code(memories.recordMemory(actor, input as never));

    expect(await record({ kind: "insight", content: "  " })).toBe(
      "invalid_input"
    );
    expect(await record({ kind: "rumour", content: "x" })).toBe(
      "invalid_input"
    );
    expect(
      await record({ kind: "insight", content: "x", importance: 11 })
    ).toBe("invalid_input");
  });

  it("reads the actor's profile snapshot, or null before there is one", async () => {
    expect(await memories.getProfileSnapshot(actor)).toBeNull();

    await service.saveProfileSnapshot(actor, {
      summary: "A careful planner.",
      factsDigest: "digest-1",
    });

    expect(await memories.getProfileSnapshot(actor)).toMatchObject({
      summary: "A careful planner.",
      version: 1,
    });
    expect(await memories.getProfileSnapshot(stranger)).toBeNull();
  });
});
