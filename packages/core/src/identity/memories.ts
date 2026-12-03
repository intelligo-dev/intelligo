/**
 * Memories and the profile snapshot, read and written through the
 * service: what a product remembers about a person beyond facts (a
 * decision, an insight, a summary of a conversation), scoped to the
 * user and the workspace like every identity read, with each write in
 * the `user_memory_audit` trail.
 *
 * The trail names a memory by id, kind and importance and never holds
 * its text: a deleted memory's text is gone with it.
 */

import { and, desc, eq } from "drizzle-orm";

import { db } from "../db";
import {
  USER_MEMORY_KINDS,
  userMemories,
  userProfileSnapshots,
} from "../db/schema";
import type {
  UserMemory,
  UserMemoryKind,
  UserProfileSnapshot,
} from "../db/schema";
import { recordMemoryAudit } from "./audit";
import { IdentityServiceError } from "./errors";
import type { FactAuditBy, IdentityActor } from "./types";

export type RecordMemoryInput = {
  /** One of `USER_MEMORY_KINDS`. */
  kind: UserMemoryKind;
  /** The memory, as text a person can read. */
  content: string;
  /** 1 to 10; 5 when omitted. Listing puts the highest first. */
  importance?: number;
  sourceProduct?: string | null;
  sourceSessionId?: string | null;
  sourceMessageIds?: string[] | null;
  metadata?: Record<string, unknown> | null;
  /** Who the audit row names. Default: an agent, unnamed. */
  by?: FactAuditBy;
};

const DEFAULT_IMPORTANCE = 5;
const MAX_LIST = 500;

function own(actor: IdentityActor) {
  return and(
    eq(userMemories.userId, actor.userId),
    eq(userMemories.workspaceId, actor.workspaceId)
  );
}

/**
 * Store a memory for the actor, with a `create` audit row in the same
 * transaction. No embedding is written: a product that searches by
 * meaning computes and stores its own. Throws `invalid_input` for empty
 * text, a kind outside `USER_MEMORY_KINDS` or an importance that is not
 * a whole number from 1 to 10.
 */
export async function recordMemory(
  actor: IdentityActor,
  input: RecordMemoryInput
): Promise<UserMemory> {
  if (typeof input.content !== "string" || input.content.trim().length === 0) {
    throw new IdentityServiceError("invalid_input", "content is required");
  }
  if (!USER_MEMORY_KINDS.includes(input.kind)) {
    throw new IdentityServiceError(
      "invalid_input",
      `kind must be one of ${USER_MEMORY_KINDS.join(", ")}`
    );
  }
  const importance = input.importance ?? DEFAULT_IMPORTANCE;
  if (!Number.isInteger(importance) || importance < 1 || importance > 10) {
    throw new IdentityServiceError(
      "invalid_input",
      "importance must be a whole number from 1 to 10"
    );
  }

  return db.transaction(async (tx) => {
    const [memory] = await tx
      .insert(userMemories)
      .values({
        id: crypto.randomUUID(),
        userId: actor.userId,
        workspaceId: actor.workspaceId,
        kind: input.kind,
        content: input.content,
        importance,
        sourceProduct: input.sourceProduct ?? null,
        sourceSessionId: input.sourceSessionId ?? null,
        sourceMessageIds: input.sourceMessageIds ?? null,
        metadata: input.metadata ?? null,
      })
      .returning();
    if (!memory) {
      throw new IdentityServiceError(
        "database_error",
        "Failed to store the memory"
      );
    }
    await recordMemoryAudit(
      {
        userId: actor.userId,
        workspaceId: actor.workspaceId,
        targetKind: "memory",
        targetId: memory.id,
        action: "create",
        actorKind: input.by?.actorKind ?? "agent",
        actorId: input.by?.actorId,
        afterValue: { kind: memory.kind, importance: memory.importance },
        reason: input.by?.reason,
      },
      tx
    );
    return memory;
  });
}

/**
 * The actor's memories, the most important first and the newest first
 * among equals; at most `limit` (default and ceiling 500), of one kind
 * when `kind` is given.
 */
export async function listMemories(
  actor: IdentityActor,
  options: { kind?: UserMemoryKind; limit?: number } = {}
): Promise<UserMemory[]> {
  const limit = Math.min(Math.max(1, options.limit ?? MAX_LIST), MAX_LIST);
  return db
    .select()
    .from(userMemories)
    .where(
      options.kind
        ? and(own(actor), eq(userMemories.kind, options.kind))
        : own(actor)
    )
    .orderBy(desc(userMemories.importance), desc(userMemories.createdAt))
    .limit(limit);
}

/**
 * Delete one of the actor's memories, with a `delete` audit row in the
 * same transaction. Throws `not_found` for an id that is not the
 * actor's in this workspace: another person's memory is
 * indistinguishable from a missing one.
 *
 * `by` names who removed it; without it the user did, at their request.
 */
export async function deleteMemory(
  actor: IdentityActor,
  memoryId: string,
  by?: FactAuditBy
): Promise<void> {
  if (typeof memoryId !== "string" || memoryId.trim().length === 0) {
    throw new IdentityServiceError("invalid_input", "memoryId is required");
  }

  await db.transaction(async (tx) => {
    // Scoped in the statement itself, so there is no moment between a
    // check and the delete for the row to be someone else's.
    const deleted = await tx
      .delete(userMemories)
      .where(and(eq(userMemories.id, memoryId), own(actor)))
      .returning({ id: userMemories.id, kind: userMemories.kind });
    if (deleted.length === 0) {
      throw new IdentityServiceError("not_found", "Memory not found");
    }
    await recordMemoryAudit(
      {
        userId: actor.userId,
        workspaceId: actor.workspaceId,
        targetKind: "memory",
        targetId: memoryId,
        action: "delete",
        ...(by
          ? { actorKind: by.actorKind ?? "agent", actorId: by.actorId }
          : { actorKind: "user", actorId: actor.userId }),
        beforeValue: { kind: deleted[0]!.kind },
        reason: by ? by.reason : "user requested deletion",
      },
      tx
    );
  });
}

/** The actor's synthesized profile, or null before the first synthesis. */
export async function getProfileSnapshot(
  actor: IdentityActor
): Promise<UserProfileSnapshot | null> {
  const [snapshot] = await db
    .select()
    .from(userProfileSnapshots)
    .where(
      and(
        eq(userProfileSnapshots.userId, actor.userId),
        eq(userProfileSnapshots.workspaceId, actor.workspaceId)
      )
    )
    .limit(1);
  return snapshot ?? null;
}
