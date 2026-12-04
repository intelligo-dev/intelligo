/**
 * The one read behind every workspace guard: the workspace a user acts
 * in and the role they hold there, from the membership row itself.
 *
 * Every page render and every action asks this. Reading the whole
 * organization for it costs a workspace's every member and invitation
 * per request; this is one indexed row.
 */

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { db } from "@intelligo-dev/core/db";
import { member, organization } from "@intelligo-dev/core/db/schema";

export type Membership = {
  workspace: { id: string; name: string; slug: string; logo?: string | null };
  membership: { id: string; role: string };
};

/**
 * `only` names the one workspace that will do. `prefer` names the one to
 * return when the user belongs to it (a session's active organization);
 * otherwise, and with neither, the workspace they joined first.
 */
export async function findMembership(
  userId: string,
  options: { only?: string; prefer?: string | null } = {}
): Promise<Membership | null> {
  const [row] = await db
    .select({
      workspaceId: organization.id,
      name: organization.name,
      slug: organization.slug,
      logo: organization.logo,
      memberId: member.id,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      options.only
        ? and(
            eq(member.userId, userId),
            eq(member.organizationId, options.only)
          )
        : eq(member.userId, userId)
    )
    .orderBy(
      ...(options.prefer
        ? [desc(sql`${member.organizationId} = ${options.prefer}`)]
        : []),
      asc(member.createdAt),
      asc(member.id)
    )
    .limit(1);

  if (!row) return null;
  return {
    workspace: {
      id: row.workspaceId,
      name: row.name,
      // A workspace the framework creates always has a slug.
      slug: row.slug ?? "",
      logo: row.logo,
    },
    membership: { id: row.memberId, role: row.role },
  };
}
