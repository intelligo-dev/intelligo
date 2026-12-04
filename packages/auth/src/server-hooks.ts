/**
 * What the Better-Auth instance does when a user or a session is
 * written: the name rule, the personal workspace and the welcome email
 * for a new user, and the active workspace for a new session.
 */

import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";

import { db } from "@intelligo-dev/core/db";
import { member } from "@intelligo-dev/core/db/schema";
import { sendWelcomeEmail } from "@intelligo-dev/core/email";
import { runInBackground } from "@intelligo-dev/core/request-context";

import { displayNameProblem } from "./request-hardening";
import { personalWorkspaceName, workspaceCreated } from "./workspace-bootstrap";
import { personalWorkspaceSlug } from "./workspace-slug";

/** The organization plugin's creation, on its system path. */
export type CreateOrganization = (input: {
  body: { name: string; slug: string; userId: string };
}) => Promise<{ id: string } | null | undefined>;

interface NewUser {
  id: string;
  email: string;
  name: string;
}

/** Provisions the personal workspace of a user who has just been created. */
async function provisionWorkspace(
  user: NewUser,
  createOrganization: CreateOrganization
): Promise<void> {
  try {
    const created = await createOrganization({
      // Deliberately no `headers`: the organization plugin throws
      // UNAUTHORIZED when headers are present but carry no session,
      // and an empty `new Headers()` counts as present. Omitting
      // them takes the system path `body.userId` exists for.
      body: {
        name: personalWorkspaceName(user),
        slug: personalWorkspaceSlug(user.email, user.id),
        userId: user.id,
      },
    });
    if (created) {
      workspaceCreated({
        workspaceId: created.id,
        userId: user.id,
        email: user.email,
      });
    }
  } catch (error) {
    // The slug is derived from the user, so a racing provisioner
    // loses on `organization.slug`'s unique index: the workspace
    // exists, which is the outcome this hook wanted. Anything else
    // is worth ops visibility, but never fails the registration.
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists|duplicate|unique|slug/i.test(message)) {
      console.error("[user.create hook] Failed to create workspace:", error);
    }
  }
}

/**
 * The hooks, given how to create an organization: the instance they
 * belong to is the one that creates it, and it does not exist yet when
 * they are declared.
 */
export function databaseHooks(
  appUrl: string,
  createOrganization: CreateOrganization
) {
  return {
    user: {
      create: {
        before: async <U extends { name?: string | null }>(user: U) => {
          const problem = displayNameProblem(user.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
          return { data: user };
        },
        after: async (user: NewUser) => {
          await provisionWorkspace(user, createOrganization);

          // Fire-and-forget: no retry or outbox, a failure is only logged.
          runInBackground(
            sendWelcomeEmail({
              to: user.email,
              userName: user.name || user.email,
              dashboardUrl: `${appUrl}/dashboard`,
            }).catch((err) =>
              console.error("[Auth] Failed to send welcome email:", err)
            )
          );
        },
      },
      update: {
        before: async <U extends { name?: string | null }>(data: U) => {
          const problem = displayNameProblem(data.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
          return { data };
        },
      },
    },
    session: {
      create: {
        before: async <S extends { userId: string }>(
          session: S
        ): Promise<{ data: S }> => {
          // A user whose account is scheduled for deletion still gets a
          // session: signing in is how they reach the restore screen.
          // `getAuthSession` treats that session as signed out everywhere
          // else (see `getPendingDeletion`).

          // Set the active organization. Reads `member` directly because
          // `/organization/list` resolves the user from a session, and this
          // hook runs while that session is being created.
          try {
            const [membership] = await db
              .select({ organizationId: member.organizationId })
              .from(member)
              .where(eq(member.userId, session.userId))
              .orderBy(member.createdAt)
              .limit(1);

            if (membership) {
              return {
                data: {
                  ...session,
                  activeOrganizationId: membership.organizationId,
                },
              };
            }
          } catch (error) {
            console.error(
              "[session.create hook] Failed to set active org:",
              error
            );
          }

          return { data: session };
        },
      },
    },
  };
}
