/**
 * The Better-Auth plugins the framework runs on: organizations as
 * workspaces, the admin plugin for impersonation, and the OAuth
 * providers a deployment declares. A product's own plugins are added
 * beside these, never in place of one.
 */

import { APIError } from "better-auth/api";
import {
  admin,
  genericOAuth,
  organization,
  twoFactor,
} from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, userAc } from "better-auth/plugins/admin/access";

import { emailBrand, sendInvitationEmail } from "@intelligo-dev/core/email";
import { runInBackground } from "@intelligo-dev/core/request-context";

import { invitationLinks } from "./invitation-links";
import { oauthProviderConfigs } from "./oauth-providers";
import {
  IMPERSONATION_SECONDS,
  workspaceNameProblem,
} from "./request-hardening";
import { PLATFORM_ADMIN_ROLE } from "./roles";
import { workspaceCeilingReached } from "./workspace-ceiling";
import { countOwnedWorkspaces } from "./workspace/ownership";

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

/** OAuth providers declared with OAUTH_PROVIDERS; see `oauth-providers.ts`. */
const OAUTH_PROVIDERS = oauthProviderConfigs(process.env);

/** Plugin ids a product's plugin may not take: the services rely on these. */
export const FRAMEWORK_PLUGIN_IDS: readonly string[] = [
  "organization",
  "admin",
  "two-factor",
  "generic-oauth",
];

function workspaces(appUrl: string) {
  return organization({
    allowUserToCreateOrganization: async () => true,
    // True refuses the creation. Counted in owned workspaces: one a
    // person was invited into is not theirs to be limited by.
    organizationLimit: async (user) =>
      workspaceCeilingReached(await countOwnedWorkspaces(user.id)),
    creatorRole: "owner",
    sendInvitationEmail: async (data) => {
      const { acceptUrl, declineUrl } = invitationLinks(appUrl, data.id);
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
  });
}

/**
 * Enabled for its impersonation endpoints, used by the console.
 * `adminRoles` is a platform role, never a workspace one: every
 * self-serve signup owns a workspace. `users.role` carries it;
 * requirePlatformAdmin promotes from PLATFORM_ADMIN_EMAILS into it.
 * Sessions are capped at 30 minutes, and one admin cannot impersonate
 * another, which keeps the audit trail meaningful.
 */
function platformAdmin() {
  return admin({
    ac: accessControl,
    roles: { user: userRole, [PLATFORM_ADMIN_ROLE]: platformAdminRole },
    defaultRole: "user",
    adminRoles: [PLATFORM_ADMIN_ROLE],
    impersonationSessionDuration: IMPERSONATION_SECONDS,
    allowImpersonatingAdmins: false,
  });
}

/** The framework's plugins, for an app served from `appUrl`. */
export function frameworkPlugins(appUrl: string) {
  return [
    workspaces(appUrl),
    platformAdmin(),
    // A second step for whoever sets an authenticator up; sign-in is
    // unchanged for everyone else. The issuer is the name the app
    // shows beside the code.
    twoFactor({ issuer: emailBrand().name || new URL(appUrl).host }),
    ...(OAUTH_PROVIDERS.length > 0
      ? [genericOAuth({ config: OAUTH_PROVIDERS })]
      : []),
  ];
}
