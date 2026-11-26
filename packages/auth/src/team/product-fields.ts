/**
 * A product's own fields on an invitation, copied onto the membership
 * when it is accepted: what the inviter says the member is to the
 * workspace, which the framework stores and never reads.
 */

import { db } from "@intelligo-dev/core/db";
import { invitation, member, users } from "@intelligo-dev/core/db/schema";
import { and, eq, inArray } from "drizzle-orm";

/** What an invitation's own row adds to the organization API's answer. */
export type InvitationDetails = {
  inviterName?: string;
  inviterEmail?: string;
  productFields?: Record<string, string>;
};

/**
 * Who sent each invitation and the product fields it carries, by
 * invitation id. The caller passes ids the organization API already
 * returned for the session's user, so the read needs no scope of its own.
 */
export async function details(
  invitationIds: readonly string[]
): Promise<Map<string, InvitationDetails>> {
  if (invitationIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: invitation.id,
      productFields: invitation.productFields,
      inviterName: users.name,
      inviterEmail: users.email,
    })
    .from(invitation)
    .leftJoin(users, eq(users.id, invitation.inviterId))
    .where(inArray(invitation.id, [...invitationIds]));
  return new Map(
    rows.map((row) => [
      row.id,
      {
        inviterName: row.inviterName ?? undefined,
        inviterEmail: row.inviterEmail ?? undefined,
        productFields: row.productFields ?? undefined,
      },
    ])
  );
}

/**
 * `invitations` with who sent each and its product fields added. An
 * inviter's email the organization API already gave is kept.
 */
export async function withDetails<
  T extends { id: string; inviterEmail?: string },
>(invitations: readonly T[]): Promise<Array<T & InvitationDetails>> {
  const extra = await details(invitations.map((invite) => invite.id));
  return invitations.map((invite) => {
    const more = extra.get(invite.id);
    return more
      ? {
          ...invite,
          inviterName: more.inviterName,
          inviterEmail: invite.inviterEmail ?? more.inviterEmail,
          productFields: more.productFields,
        }
      : invite;
  });
}

/** Keeps `fields` on an invitation the workspace just sent; nothing when there are none. */
export async function keep(
  invitationId: string | undefined,
  workspaceId: string,
  fields: Record<string, string> | undefined
): Promise<void> {
  if (!invitationId || !fields) return;
  await db
    .update(invitation)
    .set({ productFields: fields })
    .where(
      and(
        eq(invitation.id, invitationId),
        eq(invitation.organizationId, workspaceId)
      )
    );
}

/** Copies an accepted invitation's fields onto the membership it made. */
export async function copy(
  invitationId: string,
  workspaceId: string,
  userId: string
): Promise<void> {
  const [accepted] = await db
    .select({ productFields: invitation.productFields })
    .from(invitation)
    .where(eq(invitation.id, invitationId))
    .limit(1);
  if (!accepted?.productFields) return;
  await db
    .update(member)
    .set({ productFields: accepted.productFields })
    .where(
      and(eq(member.organizationId, workspaceId), eq(member.userId, userId))
    );
}

/**
 * The product fields a member's accepted invitation carried
 * (`inviteMember`'s `productFields`), or null for a member who joined
 * another way — the workspace's creator, or an invitation without them.
 * The caller scopes the read: it takes a resolved workspace and user.
 */
export async function memberProductFields(actor: {
  workspaceId: string;
  userId: string;
}): Promise<Record<string, string> | null> {
  const [row] = await db
    .select({ productFields: member.productFields })
    .from(member)
    .where(
      and(
        eq(member.organizationId, actor.workspaceId),
        eq(member.userId, actor.userId)
      )
    )
    .limit(1);
  return row?.productFields ?? null;
}
