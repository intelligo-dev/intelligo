/**
 * What a workspace's own people did to its membership and ownership:
 * who invited, removed or promoted whom, who left, who took ownership,
 * who deleted the workspace. The services say so here once the change
 * is made; the composition root decides where it goes, usually
 * `recordAuditEvent`, so a workspace's security history is in the same
 * trail as the platform's.
 *
 * This package does not import the audit package. A failed handler
 * never fails the user's action, which has already happened: it is
 * logged and dropped.
 */

import { createLogger } from "@intelligo-dev/core/logger";
import { createRegistryRef } from "@intelligo-dev/core/registry";

const log = createLogger("SecurityEvents");

/** The actions the framework's own services emit. */
export const SECURITY_EVENT = {
  memberInvited: "member.invited",
  invitationCancelled: "invitation.cancelled",
  memberJoined: "member.joined",
  memberRemoved: "member.removed",
  memberRoleChanged: "member.role_changed",
  memberLeft: "member.left",
  ownershipTransferred: "workspace.ownership_transferred",
  workspaceUpdated: "workspace.updated",
  workspaceDeleted: "workspace.deleted",
} as const;

export type SecurityEvent = {
  /** One of `SECURITY_EVENT`, or a product's own. */
  action: string;
  /** The workspace it happened in. */
  workspaceId: string;
  /** The signed-in user who did it. */
  actorId: string;
  /** The platform admin acting as `actorId`, when there is one. */
  impersonatedBy?: string | null;
  /** What it was done to. */
  resource: { kind: string; id?: string };
  /** What changed, without personal data beyond ids and roles. */
  metadata?: Record<string, unknown>;
};

export type SecurityEventHandler = (event: SecurityEvent) => Promise<void>;

const bound = createRegistryRef<SecurityEventHandler | null>(
  "auth/security-event-handler",
  null
);

/** Bind where security events go; `null` unbinds. Called once from the composition root. */
export function setSecurityEventHandler(
  handler: SecurityEventHandler | null
): void {
  bound.set(handler);
}

/**
 * `emitSecurityEvent` for a service that holds what its guard returned:
 * the workspace, the user and the session come from `by`.
 */
export function securityEventBy(
  action: string,
  by: { workspace: { id: string }; user: { id: string }; session?: object },
  resource: { kind: string; id?: string },
  metadata?: Record<string, unknown>
): Promise<void> {
  return emitSecurityEvent(
    {
      action,
      workspaceId: by.workspace.id,
      actorId: by.user.id,
      resource,
      ...(metadata ? { metadata } : {}),
    },
    by.session
  );
}

/**
 * Emit an event to the bound handler. `session` is the caller's, read
 * for `impersonatedBy`. Resolves whatever the handler does.
 */
export async function emitSecurityEvent(
  event: SecurityEvent,
  session?: object
): Promise<void> {
  const handler = bound.get();
  if (!handler) return;
  const by = (session as { impersonatedBy?: unknown } | undefined)
    ?.impersonatedBy;
  try {
    await handler({
      ...event,
      impersonatedBy: typeof by === "string" ? by : null,
    });
  } catch (error) {
    log.warn("Security event not recorded", {
      action: event.action,
      workspaceId: event.workspaceId,
      error,
    });
  }
}
