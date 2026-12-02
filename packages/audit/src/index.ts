/**
 * @intelligo-dev/audit — append-only record of who did what.
 *
 * Emitting is deliberately failure-tolerant: an audit write must never
 * break the operation being audited. `recordAuditEvent` swallows and
 * logs; callers that need the guarantee (impersonation, destructive
 * support actions) use `recordAuditEventOrThrow`.
 */

import { db } from "@intelligo-dev/core/db";
import { createLogger } from "@intelligo-dev/core/logger";
import { createRegistry } from "@intelligo-dev/core/registry";
import { and, count, desc, eq, lt } from "drizzle-orm";

import { auditEvents } from "./db/schema";

const log = createLogger("Audit");

// ---------------------------------------------------------------------------
// Sinks
// ---------------------------------------------------------------------------

/**
 * Called after an event is durably recorded. Sinks are registered by
 * the composition root, never by being imported; they exist for
 * governance work outside this package — tamper-evidence, retention
 * policy, shipping the trail to a SIEM.
 *
 * A sink runs after the write, so it cannot corrupt or delay the audit
 * row itself, and its failures are isolated: an exporter with an
 * expired credential must not break the operation being audited, nor
 * the other sinks.
 */
export type AuditSink = (event: RecordedAuditEvent) => Promise<void> | void;

/**
 * The row as written, which is what a sink needs to act on.
 *
 * Spelled out rather than inferred from `toRow`: inference gives `id`
 * the template-literal type of `crypto.randomUUID()`, which is not
 * what comes back out of the database, so every consumer would have to
 * widen it.
 */
export type RecordedAuditEvent = {
  id: string;
  workspaceId: string | null;
  actorId: string | null;
  actorKind: string;
  action: string;
  resourceKind: string;
  resourceId: string | null;
  outcome: string;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
};

const sinks = createRegistry<AuditSink>("audit/sinks");

/** Register (or replace) a sink under a stable name. */
export function registerAuditSink(name: string, sink: AuditSink): void {
  sinks.set(name, sink);
}

export function registeredAuditSinks(): string[] {
  return [...sinks.keys()];
}

export function clearAuditSinks(): void {
  sinks.clear();
}

async function fanOut(event: RecordedAuditEvent): Promise<void> {
  if (sinks.size === 0) return;

  await Promise.all(
    [...sinks.entries()].map(async ([name, sink]) => {
      try {
        await sink(event);
      } catch (error) {
        log.error("Audit sink failed", {
          sink: name,
          action: event.action,
          error,
        });
      }
    })
  );
}

export type AuditActorKind = "user" | "system" | "support";
export type AuditOutcome = "ok" | "failed";

export type AuditEventInput = {
  /** Omit for platform-level events with no tenant. */
  workspaceId?: string | null;
  /** Omit for system actors (cron, webhook, job runner). */
  actorId?: string | null;
  actorKind?: AuditActorKind;
  /** Dotted verb, e.g. "execution.completed". */
  action: string;
  /** Resource type, e.g. "execution". */
  resourceKind: string;
  resourceId?: string | null;
  outcome?: AuditOutcome;
  metadata?: Record<string, unknown>;
};

function toRow(event: AuditEventInput) {
  return {
    id: crypto.randomUUID(),
    workspaceId: event.workspaceId ?? null,
    actorId: event.actorId ?? null,
    actorKind: event.actorKind ?? (event.actorId ? "user" : "system"),
    action: event.action,
    resourceKind: event.resourceKind,
    resourceId: event.resourceId ?? null,
    outcome: event.outcome ?? "ok",
    metadata: event.metadata ?? null,
  };
}

/**
 * Record an audit event. Never throws — a failed audit write is logged
 * and swallowed so it cannot take down the audited operation.
 */
export async function recordAuditEvent(event: AuditEventInput): Promise<void> {
  try {
    const row = toRow(event);
    await db.insert(auditEvents).values(row);
    await fanOut({ ...row, createdAt: new Date() });
  } catch (error) {
    log.error("Audit write failed", {
      action: event.action,
      resourceKind: event.resourceKind,
      error,
    });
  }
}

/**
 * A security event as `@intelligo-dev/auth` emits one. Declared here by
 * shape: neither package imports the other.
 */
export type SecurityEventInput = {
  action: string;
  workspaceId: string;
  actorId: string;
  impersonatedBy?: string | null;
  resource: { kind: string; id?: string };
  metadata?: Record<string, unknown>;
};

/**
 * Record what a workspace's own people did to its membership and
 * ownership, as a row of that workspace's trail. Bound from the
 * composition root: `setSecurityEventHandler(recordSecurityEvent)`.
 *
 * A change made while a platform admin acted as the user is a `support`
 * row naming the admin. A deleted workspace's row keeps no
 * `workspaceId`, which would point at nothing; `resourceId` has it.
 * Never throws, as `recordAuditEvent` does not.
 */
export async function recordSecurityEvent(
  event: SecurityEventInput
): Promise<void> {
  const metadata = {
    ...event.metadata,
    ...(event.impersonatedBy ? { impersonatedBy: event.impersonatedBy } : {}),
  };
  await recordAuditEvent({
    workspaceId:
      event.action === "workspace.deleted" ? null : event.workspaceId,
    actorId: event.actorId,
    actorKind: event.impersonatedBy ? "support" : "user",
    action: event.action,
    resourceKind: event.resource.kind,
    resourceId: event.resource.id ?? null,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  });
}

/**
 * Record an audit event, propagating failures. Use where the audit
 * trail is part of the contract (impersonation, destructive support
 * actions) and the operation must abort if it cannot be recorded.
 */
export async function recordAuditEventOrThrow(
  event: AuditEventInput
): Promise<void> {
  const row = toRow(event);
  await db.insert(auditEvents).values(row);
  // Sinks stay failure-isolated even here. The contract this function
  // adds is that the *event was recorded*; a downstream exporter being
  // unreachable does not make it unrecorded, and failing the caller
  // over it would mean an expired SIEM token could block impersonation
  // and every destructive support action.
  await fanOut({ ...row, createdAt: new Date() });
}

export type QueryAuditEventsOptions = {
  workspaceId?: string;
  action?: string;
  resourceKind?: string;
  resourceId?: string;
  /** Keyset pagination: return events created strictly before this. */
  before?: Date;
  limit?: number;
  /** Offset pagination: skip this many of the matching events. */
  offset?: number;
};

function auditFilters(options: QueryAuditEventsOptions) {
  return [
    options.workspaceId
      ? eq(auditEvents.workspaceId, options.workspaceId)
      : undefined,
    options.action ? eq(auditEvents.action, options.action) : undefined,
    options.resourceKind
      ? eq(auditEvents.resourceKind, options.resourceKind)
      : undefined,
    options.resourceId
      ? eq(auditEvents.resourceId, options.resourceId)
      : undefined,
    options.before ? lt(auditEvents.createdAt, options.before) : undefined,
  ].filter(Boolean);
}

/** Most-recent-first query for the admin console. */
export async function queryAuditEvents(options: QueryAuditEventsOptions = {}) {
  const filters = auditFilters(options);
  return db
    .select()
    .from(auditEvents)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(Math.min(options.limit ?? 50, 500))
    .offset(Math.max(0, Math.floor(options.offset ?? 0)));
}

/** How many events `queryAuditEvents` would page through with these filters. */
export async function countAuditEvents(
  options: Omit<QueryAuditEventsOptions, "limit" | "offset"> = {}
): Promise<number> {
  const filters = auditFilters(options);
  const [row] = await db
    .select({ n: count() })
    .from(auditEvents)
    .where(filters.length > 0 ? and(...filters) : undefined);
  return Number(row?.n ?? 0);
}

/**
 * Clear who a user was from every audit event they acted in: the actor
 * and the email recorded with it. The events themselves stay — what was
 * done, to what, and when — which is the one change the append-only
 * trigger allows. Returns the number of rows changed. For an account's
 * erasure, called before the user row is deleted: afterwards the rows no
 * longer name the user's id and cannot be found by it.
 */
export async function eraseActorFromAuditEvents(
  userId: string
): Promise<number> {
  if (!userId) throw new Error("eraseActorFromAuditEvents: userId is required");
  const rows = await db
    .update(auditEvents)
    .set({ actorId: null, actorEmail: null })
    .where(eq(auditEvents.actorId, userId))
    .returning({ id: auditEvents.id });
  return rows.length;
}

export { auditEvents } from "./db/schema";
export type { AuditEvent, InsertAuditEvent } from "./db/schema";

// Memory-audit event contract — see ./memory-audit.ts for
// why this is a type-only re-export rather than a second writer.
export type {
  AuditTargetKind as MemoryAuditTargetKind,
  AuditAction as MemoryAuditAction,
  AuditActorKind as MemoryAuditActorKind,
  UserMemoryAuditRow,
  InsertUserMemoryAudit,
  RecordMemoryAuditInput,
} from "./memory-audit";
