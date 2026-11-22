/**
 * The Better-Auth instance: email + password, optional Google/GitHub OAuth,
 * organizations as workspaces, and the admin plugin for impersonation.
 * Configured at module load; reaches the database and email provider.
 */

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, genericOAuth, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, userAc } from "better-auth/plugins/admin/access";
import { PLATFORM_ADMIN_ROLE } from "./roles";
import { resolveTrustedOrigins } from "./trusted-origins";
import {
  AUTH_RATE_LIMIT,
  AUTH_RATE_LIMIT_RULES,
  displayNameProblem,
  IMPERSONATION_SECONDS,
  ipAddressOptions,
  SERVICE_ONLY_ADMIN_PATHS,
  SERVICE_ONLY_ORGANIZATION_PATHS,
  SESSION_LIFETIME,
  workspaceNameProblem,
} from "./request-hardening";
import { APIError } from "better-auth/api";

/**
 * Access control for the platform role. Better-Auth refuses an `adminRoles`
 * entry no role definition backs ("Invalid admin roles"). `platform-admin`
 * may find users and impersonate one, which the admin package wraps with a
 * reason and an audit event, and nothing else of the plugin's: setting a
 * role, a password or an email, banning and deleting would happen with
 * neither.
 */
const accessControl = createAccessControl(defaultStatements);
const platformAdminRole = accessControl.newRole({
  user: ["impersonate", "list", "get"],
});
const userRole = accessControl.newRole(userAc.statements);
import { db } from "@intelligo-dev/core/db";
import {
  users,
  sessions,
  accounts,
  verifications,
  organization as organizationTable,
  member,
  invitation,
  rateLimits,
} from "@intelligo-dev/core/db/schema";
import {
  ConsoleProvider,
  getEmailProvider,
  sendVerifyEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
  sendInvitationEmail,
} from "@intelligo-dev/core/email";
import { eq } from "drizzle-orm";
import { invitationLinks } from "./invitation-links";
import { oauthProviderConfigs } from "./oauth-providers";
import { personalWorkspaceSlug } from "./workspace-slug";
import {
  personalWorkspaceName,
  workspaceCreated,
} from "./workspace-bootstrap";
import { workspaceCeilingReached } from "./workspace-ceiling";
import { countOwnedWorkspaces } from "./workspace/ownership";
import { runInBackground } from "@intelligo-dev/core/request-context";

/**
 * The origin this app is served from. `NEXT_PUBLIC_APP_URL` is required, but
 * auth is configured at module load, before any composition root asserts it,
 * and the absolute links in email still need a concrete host.
 */
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:4000";

/**
 * Origins the CSRF check accepts. The fallback above must NOT apply here:
 * a guessed port rejects every sign-in. See `resolveTrustedOrigins`.
 */
const TRUSTED_ORIGINS = resolveTrustedOrigins(process.env);

/** OAuth providers declared with OAUTH_PROVIDERS; see `oauth-providers.ts`. */
const OAUTH_PROVIDERS = oauthProviderConfigs(process.env);

export const auth = betterAuth({
  // Explicit, so the documented name is the one honoured; AUTH_SECRET is
  // accepted as an alias.
  secret: process.env.BETTER_AUTH_SECRET ?? process.env.AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
      organization: organizationTable,
      member: member,
      invitation: invitation,
      rateLimit: rateLimits,
    },
  }),

  baseURL: APP_URL,

  user: {
    additionalFields: {
      // Carried on every session's user, so the guards can tell an
      // account scheduled for deletion without another query. Never
      // settable through the user API.
      deletedAt: { type: "date", required: false, input: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    // Verification is required exactly when a verification email can be
    // sent. Without a provider the link only reaches the server console,
    // so requiring it would lock every new account out — in production
    // as much as in development. `validateEnv` refuses that case in
    // production unless EMAIL_PROVIDER=console.
    requireEmailVerification: !(getEmailProvider() instanceof ConsoleProvider),
    // A reset is what a user does when they think someone else has their
    // password: every session open before it ends with it.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      runInBackground(
        sendPasswordResetEmail({
          to: user.email,
          userName: user.name || user.email,
          resetUrl: url,
        }).catch((err) =>
          console.error("[Auth] Failed to send password reset email:", err)
        )
      );
    },
  },

  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => {
      runInBackground(
        sendVerifyEmail({
          to: user.email,
          userName: user.name || user.email,
          verificationUrl: url,
        }).catch((err) =>
          console.error("[Auth] Failed to send verification email:", err)
        )
      );
    },
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
  },

  socialProviders: {
    // Each OAuth provider is enabled only when its env vars are set.
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),

    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ? {
          github: {
            clientId: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET,
          },
        }
      : {}),
  },

  session: SESSION_LIFETIME,

  trustedOrigins: TRUSTED_ORIGINS,

  // Counted in the database rather than per process: a deployment with
  // several instances, or a serverless one that starts a new process per
  // burst, otherwise gives every instance its own allowance of sign-in
  // and reset attempts.
  rateLimit: {
    ...AUTH_RATE_LIMIT,
    customRules: AUTH_RATE_LIMIT_RULES,
    storage: "database",
    modelName: "rateLimit",
  },

  disabledPaths: [
    ...SERVICE_ONLY_ORGANIZATION_PATHS,
    ...SERVICE_ONLY_ADMIN_PATHS,
  ],

  advanced: {
    ipAddress: ipAddressOptions(process.env),
  },

  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const problem = displayNameProblem(user.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
          return { data: user };
        },
        after: async (user) => {
          // Provision the personal workspace.
          try {
            const created = await auth.api.createOrganization({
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
            const message =
              error instanceof Error ? error.message : String(error);
            if (!/already exists|duplicate|unique|slug/i.test(message)) {
              console.error(
                "[user.create hook] Failed to create workspace:",
                error
              );
            }
          }

          // Fire-and-forget: no retry or outbox, a failure is only logged.
          const dashboardUrl = `${APP_URL}/dashboard`;
          runInBackground(
            sendWelcomeEmail({
              to: user.email,
              userName: user.name || user.email,
              dashboardUrl,
            }).catch((err) =>
              console.error("[Auth] Failed to send welcome email:", err)
            )
          );
        },
      },
      update: {
        before: async (data) => {
          const problem = displayNameProblem(data.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
          return { data };
        },
      },
    },
    session: {
      create: {
        before: async (session): Promise<{ data: typeof session }> => {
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
  },

  plugins: [
    organization({
      allowUserToCreateOrganization: async () => true,
      // True refuses the creation. Counted in owned workspaces: one a
      // person was invited into is not theirs to be limited by.
      organizationLimit: async (user) =>
        workspaceCeilingReached(await countOwnedWorkspaces(user.id)),
      creatorRole: "owner",
      sendInvitationEmail: async (data) => {
        const { acceptUrl, declineUrl } = invitationLinks(APP_URL, data.id);
        runInBackground(
          sendInvitationEmail({
            to: data.email,
            inviterName: data.inviter?.user?.name || "A team member",
            workspaceName: data.organization?.name || "a workspace",
            role: data.role || "member",
            acceptUrl,
            declineUrl,
          }).catch((err) =>
            console.error("[Auth] Failed to send invitation email:", err)
          )
        );
      },
      invitationExpiresIn: 60 * 60 * 24 * 7,
      // A workspace's name is printed in invitation emails, so it is
      // held to the name rule whichever path creates or renames it.
      organizationHooks: {
        beforeCreateOrganization: async ({ organization }) => {
          const problem = workspaceNameProblem(organization.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
        },
        beforeUpdateOrganization: async ({ organization }) => {
          const problem = workspaceNameProblem(organization.name);
          if (problem) throw new APIError("BAD_REQUEST", { message: problem });
        },
      },
    }),
    /**
     * Enabled for its impersonation endpoints, used by the console.
     * `adminRoles` is a platform role, never a workspace one: every
     * self-serve signup owns a workspace. `users.role` carries it;
     * requirePlatformAdmin promotes from PLATFORM_ADMIN_EMAILS into it.
     * Sessions are capped at 30 minutes, and one admin cannot impersonate
     * another, which keeps the audit trail meaningful.
     */
    admin({
      ac: accessControl,
      roles: { user: userRole, [PLATFORM_ADMIN_ROLE]: platformAdminRole },
      defaultRole: "user",
      adminRoles: [PLATFORM_ADMIN_ROLE],
      impersonationSessionDuration: IMPERSONATION_SECONDS,
      allowImpersonatingAdmins: false,
    }),
    ...(OAUTH_PROVIDERS.length > 0
      ? [genericOAuth({ config: OAUTH_PROVIDERS })]
      : []),
  ],
});
