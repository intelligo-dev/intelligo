/**
 * Telling a workspace's owner that someone joined. Fire-and-forget: the
 * acceptance it follows has already succeeded, and nothing here may
 * fail it.
 */

import { createLogger } from "@intelligo-dev/core/logger";

import type { OrgMember } from "../org-api";
import { auth } from "../server";
import type { TeamServicePorts } from "./ports";

const log = createLogger("TeamService");

/**
 * `organization` is the one just joined, not one resolved from the
 * session, whose active organization may still be another.
 */
export async function noticeMemberJoined(
  notify: NonNullable<TeamServicePorts["notifyMemberJoined"]>,
  organization:
    { id: string; name: string; members?: OrgMember[] } | null | undefined,
  headers: Headers
): Promise<void> {
  try {
    const session = await auth.api.getSession({ headers });
    if (!session?.session || !organization) return;
    const owner = organization.members?.find((m) => m.role === "owner");
    if (!owner) return;
    notify({
      workspaceId: organization.id,
      workspaceName: organization.name,
      memberName: session.user?.name || "A new member",
      memberEmail: session.user?.email || "",
      ownerId: owner.userId,
    }).catch((err) =>
      log.error("Failed to send join notification", { error: err })
    );
  } catch (notifError) {
    log.error("Notification lookup failed", { error: notifError });
  }
}
