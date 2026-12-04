/**
 * Against a real Postgres; runs only when DATABASE_URL is set. Core does not
 * depend on @intelligo-dev/auth, so fixtures are inserted with a raw `pg`
 * client.
 *
 * Run:
 *   DATABASE_URL=postgres://intelligo:intelligo@localhost:5432/intelligo \
 *     pnpm vitest run packages/core/src/conversations/service.integration.test.ts
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const DATABASE_URL = process.env.DATABASE_URL;
const d = DATABASE_URL ? describe : describe.skip;

d("conversations service — real DB integration", () => {
  const client = new Client({ connectionString: DATABASE_URL });
  const suffix = Date.now();
  const workspaceId = `conv-it-ws-${suffix}`;
  const userId = `conv-it-user-${suffix}`;
  const otherUserId = `conv-it-user-other-${suffix}`;

  let service: typeof import("./service") &
    typeof import("./sharing") &
    typeof import("./votes");
  let isConversationServiceError: typeof import("./errors").isConversationServiceError;

  const actor = { workspaceId, userId };
  const otherActor = { workspaceId, userId: otherUserId };

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    service = {
      ...(await import("./service")),
      ...(await import("./sharing")),
      ...(await import("./votes")),
    };
    ({ isConversationServiceError } = await import("./errors"));

    await client.connect();
    await client.query(
      `INSERT INTO organization (id, name, slug, created_at, updated_at)
       VALUES ($1, 'Conv IT WS', $2, now(), now())`,
      [workspaceId, `conv-it-${suffix}`]
    );
    for (const [id, email] of [
      [userId, `conv-it-${suffix}@example.test`],
      [otherUserId, `conv-it-other-${suffix}@example.test`],
    ]) {
      await client.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Conv IT', $2, true, now(), now())`,
        [id, email]
      );
      await client.query(
        `INSERT INTO member (id, organization_id, user_id, role, created_at)
         VALUES ($1, $2, $3, 'member', now())`,
        [`member-${id}`, workspaceId, id]
      );
    }
  });

  afterAll(async () => {
    await client.query(`DELETE FROM conversations WHERE workspace_id = $1`, [
      workspaceId,
    ]);
    await client.query(`DELETE FROM organization WHERE id = $1`, [workspaceId]);
    await client.query(`DELETE FROM users WHERE id = ANY($1)`, [
      [userId, otherUserId],
    ]);
    await client.end();
  });

  it("createConversation then getConversation round-trips, scoped to the actor", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    expect(conv.workspaceId).toBe(workspaceId);
    expect(conv.userId).toBe(userId);

    const fetched = await service.getConversation(actor, conv.id);
    expect(fetched.id).toBe(conv.id);
  });

  it("keeps why a reply ended early, and forgets it when the reply is stored again whole", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const id = `m-stop-${conv.id}`;
    const stored = async () => {
      const [row] = await service.getMessages(actor, conv.id);
      return { stopReason: row?.stopReason, stopCode: row?.stopCode };
    };

    await service.upsertMessages(conv.id, [
      {
        id,
        role: "assistant",
        parts: [{ type: "text", text: "Half an ans" }],
        stopReason: "hold_refused",
        stopCode: "insufficient_credits",
      },
    ]);
    expect(await stored()).toEqual({
      stopReason: "hold_refused",
      stopCode: "insufficient_credits",
    });

    await service.upsertMessages(conv.id, [
      { id, role: "assistant", parts: [{ type: "text", text: "An answer." }] },
    ]);
    expect(await stored()).toEqual({ stopReason: null, stopCode: null });
  });

  it("getConversation throws not_found for another user's conversation", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    await expect(
      service.getConversation(otherActor, conv.id)
    ).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "not_found"
    );
  });

  it("createConversation returns the actor's own row for a taken id, and refuses another actor's", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    const again = await service.createConversation(actor, {
      id: conv.id,
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    expect(again.id).toBe(conv.id);

    await expect(
      service.createConversation(otherActor, {
        id: conv.id,
        agentId: "assistant",
        modelId: "google/gemini-2.5-flash",
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "forbidden"
    );
  });

  it("a share link is a token that sharing again after unsharing replaces", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const notFound = (err: unknown) =>
      isConversationServiceError(err) && err.code === "not_found";

    const shared = await service.setConversationVisibility(
      actor,
      conv.id,
      "public"
    );
    const first = shared.shareToken;
    expect(first).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(service.shareRef(shared)).toBe(first);
    expect((await service.getPublicConversation(first!)).id).toBe(conv.id);
    await expect(service.getPublicConversation(conv.id)).rejects.toSatisfy(
      notFound
    );

    const again = await service.setConversationVisibility(
      actor,
      conv.id,
      "public"
    );
    expect(again.shareToken).toBe(first);

    const unshared = await service.setConversationVisibility(
      actor,
      conv.id,
      "private"
    );
    expect(unshared.shareToken).toBeNull();
    await expect(service.getPublicMessages(first!)).rejects.toSatisfy(notFound);

    const reshared = await service.setConversationVisibility(
      actor,
      conv.id,
      "public"
    );
    expect(reshared.shareToken).not.toBe(first);
    await expect(service.getPublicConversation(first!)).rejects.toSatisfy(
      notFound
    );
  });

  it("reads the latest messages of a long shared conversation, oldest first, from a link already resolved", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await service.upsertMessages(
      conv.id,
      Array.from({ length: 6 }, (_, index) => ({
        id: `m-share-${suffix}-${index}`,
        role: index % 2 === 0 ? "user" : "assistant",
        parts: [{ type: "text", text: `message ${index}` }],
      }))
    );
    const shared = await service.setConversationVisibility(
      actor,
      conv.id,
      "public"
    );
    const ref = shared.shareToken!;
    const conversation = await service.getPublicConversation(ref);

    const latest = await service.getPublicMessages(ref, {
      conversation,
      limit: 4,
    });
    expect(latest.map((message) => message.id)).toEqual(
      [2, 3, 4, 5].map((index) => `m-share-${suffix}-${index}`)
    );
    expect(await service.getPublicMessages(ref)).toHaveLength(6);
  });

  it("follows the deployment's sharing mode: off refuses and hides, workspace opens to members only", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const notFound = (err: unknown) =>
      isConversationServiceError(err) && err.code === "not_found";
    const shared = await service.setConversationVisibility(
      actor,
      conv.id,
      "public"
    );
    const ref = service.shareRef(shared);
    try {
      service.setConversationSharing("workspace");
      // A member of the workspace opens it; nobody signed in, or a stranger, does not.
      expect(
        (
          await service.getPublicConversation(ref, {
            readerUserId: otherUserId,
          })
        ).id
      ).toBe(conv.id);
      await expect(service.getPublicConversation(ref)).rejects.toSatisfy(
        notFound
      );
      await expect(
        service.getPublicMessages(ref, { readerUserId: "nobody" })
      ).rejects.toSatisfy(notFound);

      service.setConversationSharing("off");
      await expect(
        service.getPublicConversation(ref, { readerUserId: userId })
      ).rejects.toSatisfy(notFound);
      const other = await service.createConversation(actor, {
        agentId: "assistant",
        modelId: "google/gemini-2.5-flash",
      });
      await expect(
        service.setConversationVisibility(actor, other.id, "public")
      ).rejects.toSatisfy(
        (err: unknown) =>
          isConversationServiceError(err) && err.code === "sharing_off"
      );
      // Unsharing still works, so a deployment can turn sharing off and clean up.
      expect(
        (await service.setConversationVisibility(actor, conv.id, "private"))
          .visibility
      ).toBe("private");
    } finally {
      service.setConversationSharing("public");
    }
  });

  it("follows a workspace's own sharing mode where the product resolves one", async () => {
    const notFound = (err: unknown) =>
      isConversationServiceError(err) && err.code === "not_found";
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const ref = service.shareRef(
      await service.setConversationVisibility(actor, conv.id, "public")
    );
    const asked: string[] = [];
    try {
      // The deployment shares publicly; this workspace keeps to itself.
      service.setConversationSharingResolver((id) => {
        asked.push(id);
        return id === workspaceId ? "workspace" : "public";
      });
      expect(await service.conversationSharingFor(workspaceId)).toBe(
        "workspace"
      );
      expect(await service.conversationSharingFor("another")).toBe("public");
      await expect(service.getPublicConversation(ref)).rejects.toSatisfy(
        notFound
      );
      expect(
        (
          await service.getPublicConversation(ref, {
            readerUserId: otherUserId,
          })
        ).id
      ).toBe(conv.id);
      expect(asked).toContain(workspaceId);

      // Off for this workspace: no link answers and nothing new is shared.
      service.setConversationSharingResolver(async () => "off" as const);
      await expect(
        service.getPublicConversation(ref, { readerUserId: userId })
      ).rejects.toSatisfy(notFound);
      const other = await service.createConversation(actor, {
        agentId: "assistant",
        modelId: "google/gemini-2.5-flash",
      });
      await expect(
        service.setConversationVisibility(actor, other.id, "public")
      ).rejects.toSatisfy(
        (err: unknown) =>
          isConversationServiceError(err) && err.code === "sharing_off"
      );

      // A resolver that fails closes the link, it does not open it.
      service.setConversationSharingResolver(() => {
        throw new Error("settings unavailable");
      });
      expect(await service.conversationSharingFor(workspaceId)).toBe("off");
      await expect(
        service.getPublicConversation(ref, { readerUserId: userId })
      ).rejects.toSatisfy(notFound);
    } finally {
      service.setConversationSharingResolver(null);
      await service.setConversationVisibility(actor, conv.id, "private");
    }
    // Without a resolver the deployment's mode is the answer again.
    expect(await service.conversationSharingFor(workspaceId)).toBe("public");
  });

  it("lists a workspace's shared conversations with who shared them, and unshares one of its own only", async () => {
    const mine = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
      title: "Shared by me",
    });
    const theirs = await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
      title: "Shared by a colleague",
    });
    await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
      title: "Kept private",
    });
    await service.setConversationVisibility(actor, mine.id, "public");
    const ref = service.shareRef(
      await service.setConversationVisibility(otherActor, theirs.id, "public")
    );

    // Among the titles this test made: earlier ones left their own shared.
    const titles = ["Shared by me", "Shared by a colleague", "Kept private"];
    const listed = (await service.listSharedConversations(workspaceId)).filter(
      (row) => titles.includes(row.title ?? "")
    );
    expect(listed.map((row) => row.title).sort()).toEqual([
      "Shared by a colleague",
      "Shared by me",
    ]);
    expect(listed.find((row) => row.id === theirs.id)).toMatchObject({
      sharedBy: { id: otherUserId, name: "Conv IT" },
    });
    // The link itself is not in the list: whoever reads it manages, not opens.
    expect(JSON.stringify(listed)).not.toContain(ref);
    expect(await service.listSharedConversations("another-workspace")).toEqual(
      []
    );

    // Another workspace's id unshares nothing.
    expect(
      await service.unshareConversation("another-workspace", theirs.id)
    ).toBe(false);
    expect((await service.getPublicConversation(ref)).id).toBe(theirs.id);

    expect(await service.unshareConversation(workspaceId, theirs.id)).toBe(
      true
    );
    await expect(service.getPublicConversation(ref)).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "not_found"
    );
    const left = (await service.listSharedConversations(workspaceId)).map(
      (row) => row.id
    );
    expect(left).toContain(mine.id);
    expect(left).not.toContain(theirs.id);
    await service.setConversationVisibility(actor, mine.id, "private");
  });

  it("a share link stops answering once its author leaves the workspace or deletes their account", async () => {
    const notFound = (err: unknown) =>
      isConversationServiceError(err) && err.code === "not_found";
    const conv = await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const shared = await service.setConversationVisibility(
      otherActor,
      conv.id,
      "public"
    );
    const ref = service.shareRef(shared);
    expect((await service.getPublicConversation(ref)).id).toBe(conv.id);

    await client.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [
      otherUserId,
    ]);
    await expect(service.getPublicConversation(ref)).rejects.toSatisfy(
      notFound
    );
    await client.query(`UPDATE users SET deleted_at = NULL WHERE id = $1`, [
      otherUserId,
    ]);
    expect((await service.getPublicConversation(ref)).id).toBe(conv.id);

    await client.query(
      `DELETE FROM member WHERE user_id = $1 AND organization_id = $2`,
      [otherUserId, workspaceId]
    );
    await expect(service.getPublicConversation(ref)).rejects.toSatisfy(
      notFound
    );
    await expect(service.getPublicMessages(ref)).rejects.toSatisfy(notFound);

    await client.query(
      `INSERT INTO member (id, organization_id, user_id, role, created_at)
       VALUES ($1, $2, $3, 'member', now())`,
      [`member-${otherUserId}`, workspaceId, otherUserId]
    );
  });

  it("a conversation shared before tokens existed still answers to its id", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await client.query(
      `UPDATE conversations SET visibility = 'public', share_token = NULL WHERE id = $1`,
      [conv.id]
    );
    expect((await service.getPublicConversation(conv.id)).id).toBe(conv.id);
    expect(await service.getPublicMessages(conv.id)).toEqual([]);
  });

  it("listConversations only returns the actor's own conversations", async () => {
    await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    const list = await service.listConversations(actor, { limit: 100 });
    expect(list.length).toBeGreaterThan(0);

    const otherList = await service.listConversations(otherActor, {
      limit: 100,
    });
    const overlap = list.filter((c) => otherList.some((o) => o.id === c.id));
    expect(overlap).toHaveLength(0);
  });

  it("renameConversation updates the title within scope", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    const renamed = await service.renameConversation(
      actor,
      conv.id,
      "  New Title  "
    );
    expect(renamed.title).toBe("New Title");
  });

  it("renameConversation refuses a title that is not text as invalid input", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    // A server action hands on whatever the client sent.
    for (const title of [undefined, null, 42, { title: "x" }]) {
      const err = await service
        .renameConversation(actor, conv.id, title as unknown as string)
        .catch((e: unknown) => e);
      expect(isConversationServiceError(err) && err.code).toBe("invalid_input");
    }
  });

  it("renameConversation throws not_found for a conversation outside the actor's scope", async () => {
    const conv = await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    await expect(
      service.renameConversation(actor, conv.id, "Hijack")
    ).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "not_found"
    );
  });

  it("saveMessages, getMessages and upsertMessages round-trip in order", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    await service.saveMessages(actor, [
      {
        id: `msg-${suffix}-1`,
        conversationId: conv.id,
        role: "user",
        parts: JSON.stringify([{ type: "text", text: "hi" }]),
      },
    ]);

    await service.upsertMessages(conv.id, [
      {
        id: `msg-${suffix}-2`,
        role: "assistant",
        parts: [{ type: "text", text: "hello" }],
      },
    ]);

    const msgs = await service.getMessages(actor, conv.id);
    expect(msgs.map((m) => m.id)).toEqual([
      `msg-${suffix}-1`,
      `msg-${suffix}-2`,
    ]);

    // Re-upserting the same id updates in place rather than duplicating.
    await service.upsertMessages(conv.id, [
      {
        id: `msg-${suffix}-2`,
        role: "assistant",
        parts: [{ type: "text", text: "hello again" }],
      },
    ]);
    const afterUpsert = await service.getMessages(actor, conv.id);
    expect(afterUpsert).toHaveLength(2);
    expect(JSON.parse(afterUpsert[1]!.parts)).toEqual([
      { type: "text", text: "hello again" },
    ]);

    // A user message under the assistant's id leaves the assistant's row.
    await service.upsertMessages(conv.id, [
      {
        id: `msg-${suffix}-2`,
        role: "user",
        parts: [{ type: "text", text: "forged" }],
      },
    ]);
    const afterForge = await service.getMessages(actor, conv.id);
    expect(afterForge[1]!.role).toBe("assistant");
    expect(JSON.parse(afterForge[1]!.parts)).toEqual([
      { type: "text", text: "hello again" },
    ]);
  });

  it("saveMessages throws forbidden when a message targets a conversation the actor does not own", async () => {
    const conv = await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    await expect(
      service.saveMessages(actor, [
        {
          id: `msg-${suffix}-hijack`,
          conversationId: conv.id,
          role: "user",
          parts: JSON.stringify([{ type: "text", text: "hijack" }]),
        },
      ])
    ).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "forbidden"
    );
  });

  it("voteMessage and getVotes round-trip, then deleteTrailingMessages prunes", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const inserted = await service.saveMessages(actor, [
      {
        id: `msg-${suffix}-a`,
        conversationId: conv.id,
        role: "user",
        parts: JSON.stringify([{ type: "text", text: "one" }]),
      },
      {
        id: `msg-${suffix}-b`,
        conversationId: conv.id,
        role: "assistant",
        parts: JSON.stringify([{ type: "text", text: "two" }]),
      },
    ]);
    expect(inserted).toHaveLength(2);

    await service.voteMessage(actor, {
      chatId: conv.id,
      messageId: `msg-${suffix}-a`,
      type: "up",
    });
    const votes = await service.getVotes(actor, conv.id);
    expect(votes).toHaveLength(1);
    expect(votes[0]?.isUpvoted).toBe(true);

    const { deletedCount } = await service.deleteTrailingMessages(actor, {
      id: `msg-${suffix}-a`,
    });
    expect(deletedCount).toBe(1);

    const remaining = await service.getMessages(actor, conv.id);
    expect(remaining.map((m) => m.id)).toEqual([`msg-${suffix}-a`]);
  });

  it("a reply keeps the run and the model that wrote it, and a vote on it says so", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "support",
      modelId: "google/gemini-2.5-flash",
    });
    const replyId = `msg-${suffix}-origin`;
    await service.upsertMessages(conv.id, [
      {
        id: replyId,
        role: "assistant",
        parts: [{ type: "text", text: "draft" }],
        executionId: "exec-origin-1",
        modelId: "google/gemini-2.5-pro",
      },
    ]);
    // Stored again without them, as a tool-approval continuation does:
    // what wrote the reply is not forgotten.
    await service.upsertMessages(conv.id, [
      {
        id: replyId,
        role: "assistant",
        parts: [{ type: "text", text: "final" }],
      },
    ]);

    const voted = await service.voteMessage(actor, {
      chatId: conv.id,
      messageId: replyId,
      type: "down",
      reason: `  ${"x".repeat(1_200)}  `,
    });
    expect(voted).toEqual({
      agentId: "support",
      modelId: "google/gemini-2.5-pro",
      executionId: "exec-origin-1",
    });
    const [vote] = await service.getVotes(actor, conv.id);
    expect(vote?.isUpvoted).toBe(false);
    expect(vote?.reason).toHaveLength(1_000);

    // A vote changed without a reason drops the one it had.
    await service.voteMessage(actor, {
      chatId: conv.id,
      messageId: replyId,
      type: "up",
    });
    expect((await service.getVotes(actor, conv.id))[0]?.reason).toBeNull();

    const cleared = await service.clearVote(actor, {
      chatId: conv.id,
      messageId: replyId,
    });
    expect(cleared).toEqual({
      agentId: "support",
      modelId: "google/gemini-2.5-pro",
      executionId: "exec-origin-1",
    });
    expect(await service.getVotes(actor, conv.id)).toHaveLength(0);
  });

  it("a message stored before runs were kept answers with the conversation's model and no run", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const replyId = `msg-${suffix}-legacy`;
    await service.upsertMessages(conv.id, [
      { id: replyId, role: "assistant", parts: [{ type: "text", text: "a" }] },
    ]);

    expect(
      await service.voteMessage(actor, {
        chatId: conv.id,
        messageId: replyId,
        type: "up",
      })
    ).toEqual({
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
      executionId: null,
    });
    // Clearing a vote on a message that is not there is still no error.
    expect(
      await service.clearVote(actor, { chatId: conv.id, messageId: "absent" })
    ).toEqual({
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
      executionId: null,
    });
  });

  it("deleteTrailingMessages drops the message itself when inclusive, and only in its conversation", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const other = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await service.saveMessages(actor, [
      {
        id: `msg-${suffix}-first`,
        conversationId: conv.id,
        role: "user",
        parts: JSON.stringify([{ type: "text", text: "one" }]),
      },
      {
        id: `msg-${suffix}-reply`,
        conversationId: conv.id,
        role: "assistant",
        parts: JSON.stringify([{ type: "text", text: "two" }]),
      },
    ]);

    await expect(
      service.deleteTrailingMessages(actor, {
        id: `msg-${suffix}-first`,
        inclusive: true,
        conversationId: other.id,
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "not_found"
    );

    const { deletedCount } = await service.deleteTrailingMessages(actor, {
      id: `msg-${suffix}-first`,
      inclusive: true,
      conversationId: conv.id,
    });
    expect(deletedCount).toBe(2);
    expect(await service.getMessages(actor, conv.id)).toEqual([]);
  });

  it("deleteConversation removes the conversation for the owning actor", async () => {
    const conv = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    await service.deleteConversation(actor, conv.id);

    await expect(service.getConversation(actor, conv.id)).rejects.toSatisfy(
      (err: unknown) =>
        isConversationServiceError(err) && err.code === "not_found"
    );
  });

  it("deleteAllConversations only removes the actor's own conversations", async () => {
    await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    const untouched = await service.createConversation(otherActor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    const { deletedCount } = await service.deleteAllConversations(actor);
    expect(deletedCount).toBeGreaterThan(0);

    const stillThere = await service.getConversation(otherActor, untouched.id);
    expect(stillThere.id).toBe(untouched.id);
  });

  it("a conversation someone continues moves to the top of their list", async () => {
    const older = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const newer = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });

    const before = await service.listConversations(actor, { limit: 100 });
    expect(before[0]!.id).toBe(newer.id);

    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.upsertMessages(older.id, [
      {
        id: `m-continue-${suffix}`,
        role: "user",
        parts: [{ type: "text", text: "back to this one" }],
      },
    ]);

    const after = await service.listConversations(actor, { limit: 100 });
    expect(after[0]!.id).toBe(older.id);
    expect(after[1]!.id).toBe(newer.id);

    const history = await service.getConversationHistory(actor, { limit: 1 });
    expect(history.chats[0]!.id).toBe(older.id);
    expect(after[0]!.updatedAt.getTime()).toBeGreaterThan(
      older.updatedAt.getTime()
    );
  });

  it("storing a message again does not reorder the list a second time for nothing", async () => {
    const conversation = await service.createConversation(actor, {
      agentId: "assistant",
      modelId: "google/gemini-2.5-flash",
    });
    await service.upsertMessages(conversation.id, []);
    const [row] = (
      await service.listConversations(actor, { limit: 100 })
    ).filter((c) => c.id === conversation.id);
    expect(row!.updatedAt.getTime()).toBe(conversation.updatedAt.getTime());
  });

  it("getConversationHistory paginates with a cursor scoped to the actor", async () => {
    for (let i = 0; i < 3; i++) {
      await service.createConversation(actor, {
        agentId: "assistant",
        modelId: "google/gemini-2.5-flash",
      });
    }

    const page1 = await service.getConversationHistory(actor, { limit: 2 });
    expect(page1.chats).toHaveLength(2);

    const cursor = page1.chats[page1.chats.length - 1]!.id;
    const page2 = await service.getConversationHistory(actor, {
      limit: 2,
      endingBefore: cursor,
    });
    expect(
      page2.chats.every((c) => !page1.chats.some((p) => p.id === c.id))
    ).toBe(true);
  });
});
