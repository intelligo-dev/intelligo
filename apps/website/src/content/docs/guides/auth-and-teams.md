---
title: Auth, workspaces and roles
description: Guard pages, Server Actions and route handlers by session, workspace and role, and see how sign-in, invitations and workspace switching work.
order: 5
---

A fresh install already signs users up, gives each one a personal workspace, and keeps every page under `(app)` behind a session. By the end of this page your own code knows who is calling, which workspace they are in, and whether their role allows the action.

## Guard first, then query

Three guards from `@intelligo-dev/auth` cover every server entry point. Each throws an `AuthGuardError` whose `code` is `unauthenticated`, `no_workspace` or `forbidden` — `isAuthGuardError(error)` narrows it, so a transport can answer 401, 404 or 403. None of them redirects.

| Guard                | Returns                                    | Throws                       |
| -------------------- | ------------------------------------------ | ---------------------------- |
| `requireAuth()`      | `{ session, user }`                        | `"Unauthorized"`             |
| `requireWorkspace()` | `{ session, user, workspace, membership }` | `"No active workspace"`      |
| `requireRole(roles)` | the same context                           | `"Insufficient permissions"` |

`workspace` is `{ id, name, slug, logo }` and `membership` is `{ id, role }`. With no session at all, `requireWorkspace()` throws `unauthenticated`, the same as `requireAuth()`. `requireRole` takes an array, such as `requireRole(["owner", "admin"])`, and passes when the member holds any of them.

A Server Action calls the guard, then filters by the workspace it returned:

```ts title="actions/reports.ts"
"use server";

import { requireWorkspace } from "@intelligo-dev/auth";
import { db, workspaceEq } from "@intelligo-dev/core/db";

import { reports } from "@/lib/db/schema";

export async function listReports() {
  const { workspace } = await requireWorkspace();

  return db
    .select()
    .from(reports)
    .where(workspaceEq(reports.workspaceId, workspace.id));
}
```

Every query on a workspace-owned table filters by `workspaceId`, and by `userId` too when the rows are private to one user. `withWorkspaceFilter(column, workspaceId, ...conditions)` adds your other conditions to the scope. The workspace id comes from the guard, never from the request body.

`getAuthSession()` and `getWorkspaceContext()` are the same reads without the throw: they return `null`. Use them where you choose the response yourself, such as a page that redirects or a route handler:

```ts title="app/api/reports/route.ts"
import { getWorkspaceContext } from "@intelligo-dev/auth";

export async function GET() {
  const context = await getWorkspaceContext();
  if (!context) return Response.json({ error: "unauthorized" }, { status: 401 });
  // query with context.workspace.id
}
```

## What each role may do

Workspace roles are `owner`, `admin` and `member`; whoever creates a workspace is its owner. The shipped services and actions enforce this:

| Action                                          | owner | admin | member |
| ----------------------------------------------- | ----- | ----- | ------ |
| List members and pending invitations            | yes   | yes   | yes    |
| Invite, cancel an invitation, remove a member   | yes   | yes   | no     |
| Change a member's role (to `admin` or `member`) | yes   | yes   | no     |
| Rename the workspace, change its slug or logo   | yes   | yes   | no     |
| Checkout, buy credits, open the billing portal  | yes   | no    | no     |
| Transfer ownership, delete the workspace        | yes   | no    | no     |
| Leave the workspace                             | yes\* | yes   | yes    |

\* The only owner cannot leave: `leaveWorkspace` throws `sole_owner` until `transferOwnership` has promoted another member; an owner whose account is scheduled for deletion does not count as another. An invitation grants `admin` or `member`, never `owner`. The installed team page wires invite, cancel, remove, role change, leaving the workspace and transferring ownership. A transfer promotes the other member; you stay an owner until you leave.

## The proxy routes, the server checks

The scaffolded `proxy.ts` is next-intl's locale middleware and nothing else. The session check for everything under `(app)` runs in `app/[locale]/(app)/layout.tsx`: no session redirects to `/login`, unfinished onboarding to `/onboarding`.

For an earlier redirect, `hasSessionCookie(request)` from `@intelligo-dev/auth/edge` tells the proxy whether a session cookie is present. It neither verifies the cookie nor touches the database, so it picks a redirect and nothing more. A forged cookie gets past it and is rejected by the guards, which is why every action and route handler still calls one.

## Sign-in options

| Option             | On when                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| Email and password | Always                                                                  |
| Email verification | An email provider is configured; with none, sign-up does not require it |
| Password reset     | Always; the link goes through the same email provider                   |
| Google             | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set                   |
| GitHub             | `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set                   |
| Any OAuth/OIDC     | `OAUTH_PROVIDERS` names it and its `OAUTH_<ID>_*` values are complete   |

Without an email provider the verification link only reaches the server console, which is why it is not required then. The login and signup pages show a provider's button only when its variables are set; [Environment](/docs/getting-started/environment) lists them. Sessions last seven days and extend while in use.

### Another identity provider

A product built on a market's own platform signs in with that platform: a national job site, a bank, a company's SSO. Declare it in the environment, and its button joins Google's and GitHub's:

```ini title=".env.local"
OAUTH_PROVIDERS=acme
OAUTH_ACME_NAME=Acme
OAUTH_ACME_CLIENT_ID=…
OAUTH_ACME_CLIENT_SECRET=…
OAUTH_ACME_AUTHORIZATION_URL=https://id.example.com/oauth/authorize
OAUTH_ACME_TOKEN_URL=https://id.example.com/oauth/token
OAUTH_ACME_USERINFO_URL=https://id.example.com/oauth/user-info
OAUTH_ACME_SUBJECT_FIELD=sub
```

`SUBJECT_FIELD` names the profile field that identifies the account at the provider for good. Better-Auth reads `id` from a plain OAuth provider and `sub` from an OpenID Connect one; a plain provider that answers with `sub`, as this one does, says so here. An account whose profile lacks the field is refused, never signed in without an identity.

Register `NEXT_PUBLIC_APP_URL` + `/api/auth/callback/acme` with the provider. Declared providers need `better-auth` 1.7 or later in the app, where they are social providers like Google's. An OpenID Connect provider takes `OAUTH_<ID>_DISCOVERY_URL` instead of the three endpoints. PKCE is on unless `OAUTH_<ID>_PKCE=false`. A provider configured by half is left out, and `validateEnv` says what it is missing.

The endpoints are configuration; how the provider's profile becomes a user is code. Register a mapper from the composition root when the profile's fields are not `email`, `name` and `image`, or when some accounts have no email, which Better-Auth requires:

```ts title="lib/intelligo.ts"
import { registerOAuthProfileMapper } from "@intelligo-dev/auth";

registerOAuthProfileMapper("acme", (profile) => ({
  name: [profile.first_name, profile.last_name].filter(Boolean).join(" "),
  image: typeof profile.picture === "string" ? profile.picture : undefined,
  // Phone-only accounts: an address nobody receives mail at, unverified.
  email: profile.email ?? `${String(profile.sub)}@users.acme.invalid`,
  emailVerified: Boolean(profile.email) && profile.email_verified === true,
}));
```

The mapper is read on every sign-in, so registering it after the auth module loaded is in time.

In client components, import from `@intelligo-dev/auth/client`: `authClient`, plus `useSession`, `signIn`, `signUp` and `signOut` taken from it. Server code never imports this subpath.

### Your own Better-Auth plugins

The instance is the framework's, and a product adds to it: a plugin, a session setting, a field on the user, a request hook. `configureAuth` takes them and returns the same instance with your plugin in its types. Call it from a file the composition root imports, so it has run before anything is served:

```ts title="lib/auth.ts"
import { passkey } from "@better-auth/passkey";
import { configureAuth } from "@intelligo-dev/auth";

import { passkeys } from "@/lib/db/schema";

export const auth = configureAuth({
  plugins: [passkey()],
  // The table behind the plugin's model: yours, in your schema and migrations.
  tables: { passkey: passkeys },
  session: { expiresIn: 60 * 60 * 24 * 30 },
});
```

```ts title="lib/intelligo.ts"
import "@/lib/auth";
```

Your code calls the plugin's endpoints on what `lib/auth.ts` exports; the guards and services keep using the framework's `auth`, which is that instance. What the framework relies on stays: its own plugins (`organization`, `admin` and the declared OAuth providers), its database hooks and the `deletedAt` user field. A plugin that takes one of those ids is refused, and so is a call made after the instance has served a request in production, because the requests before it ran without your plugin.

The instance is built on first use, not at import. The client half of a plugin goes into a client of your own, which your components use beside the framework's `authClient`:

```ts title="lib/auth-client.ts"
import { passkeyClient } from "@better-auth/passkey/client";
import { createIntelligoAuthClient } from "@intelligo-dev/auth/client";

export const authClient = createIntelligoAuthClient({
  plugins: [passkeyClient()],
});
```

### Passwords and sessions

The instance holds the password rule on every path that sets one: sign-up, reset and change take a password of 8 to 128 characters with an upper-case letter, a lower-case one and a number, whatever form or client sent it. A product with another rule passes it to `configureAuth`:

```ts title="lib/auth.ts"
export const auth = configureAuth({
  passwordRule: (password) =>
    password.length < 14 ? "A password is at least 14 characters." : null,
});
```

Two-step sign-in is part of the instance: a person who sets an authenticator app up is asked for its six-digit code after the password, or for one of the backup codes shown at setup. The sign-in form asks in place, and nothing is signed in until a code is accepted. Sign-in is unchanged for everyone who has not set it up.

The `security-settings` block is the page for a signed-in person: change the password, which signs the account out everywhere else, turn two-step sign-in on or off, and see and end the sessions it is signed in from. Its list comes from `createAccountSecurityService()`, whose `listSessions`, `revokeSession` and `revokeOtherSessions` each resolve the caller and look a session up among the caller's own. An admin acting as a user reads the list and can end nothing: the password, the email, the account's deletion and its sessions are the owner's.

## Invitations and the team service

`createTeamService(ports)` owns membership: `inviteMember`, `cancelInvitation`, `removeMember`, `updateMemberRole`, `acceptInvitation`, `rejectInvitation` and the lists. Each method authorizes itself. What the auth package must not know arrives as a port, bound in a file you own:

<!-- snippet: packages/registry/base/team-settings/lib/team.ts#team -->

```ts title="lib/team.ts"
export const team = createTeamService({
  checkMemberLimit: checkTeamMemberLimit,
  // Invitation emails reach any address from this deployment's domain,
  // so they are capped per sender and per workspace.
  checkInvitationRate: async ({ userId, workspaceId }) => {
    const [byUser, byWorkspace] = await Promise.all([
      checkRateLimit(`user:${userId}`, {
        limit: INVITATIONS_PER_HOUR.user,
        windowMs: HOUR_MS,
        endpoint: "invitation",
      }),
      checkRateLimit(workspaceId, {
        limit: INVITATIONS_PER_HOUR.workspace,
        windowMs: HOUR_MS,
        endpoint: "invitation",
      }),
    ]);
    return { allowed: byUser.allowed && byWorkspace.allowed };
  },
  notifyMemberJoined: ({ workspaceId, memberName, memberEmail, ownerId }) =>
    triggerTeamMemberJoinedNotification({
      userId: ownerId,
      workspaceId,
      memberName,
      memberEmail,
    }),
});
```

`checkMemberLimit` is how a plan's seat count reaches invitations without `@intelligo-dev/auth` importing billing. The counts are `TEAM_MEMBER_LIMITS` in `lib/plans.ts`, which the [composition root](/docs/concepts/composition-root) registers with `registerTeamMemberLimits`; a plan left out of that map has one seat, so every invitation on it is refused.

[Plans and features](/docs/guides/plans-and-features) covers the rest of a plan. Leave `sendInvitationEmail` unbound: the auth server already sends the email, with a link to `/accept-invitation/<id>` that is valid for seven days.

Every failure is a `TeamServiceError` with a `code`: `member_limit_reached` (with `meta.limit`), `invitation_not_found`, `sole_owner`, `forbidden`, `invalid_input`, `accept_verification_failed` or `provider_error`. The installed `actions/team.ts` checks `isTeamServiceError(error)`, maps the code to a message in `messages/en/team-settings.json` and returns `{ success: false, error }`; anything unmapped gets the generic message, so internals never reach the UI. The pages are [team-settings](/blocks/team-settings) and [invitation-accept](/blocks/invitation-accept).

## Switching workspaces

The installed switcher calls `authClient.organization.setActive({ organizationId })`; on the server, `switchWorkspace(organizationId)` on the workspace service does the same. The choice persists in `sessions.activeOrganizationId`, and `requireWorkspace()` falls back to the user's first workspace when it is empty or no longer valid. When you call Better-Auth's organization API yourself, pass the `organizationId` from the guard rather than relying on the active one.

The first time a user gets a workspace, `ensureUserWorkspace` calls `onWorkspaceCreated` from `lib/workspace-bootstrap.ts` — the place for trial credits or a welcome notification. See [Config seams](/docs/registry/config-seams).

The hook runs for each workspace that is created, not once per person: someone left with no workspace (an account restored after its deletion was scheduled, a member removed from the only workspace they had) gets a new personal one on their next page, and the hook with it. `provisionTrialCredits` allows for that, since it counts trials by email address and grants three at most, and its record outlives the workspace. A grant of your own in the hook should be keyed to the person in the same way.

## Platform admins

A platform admin is a row, not a workspace role: `users.role` holds `platform-admin`. List emails in `PLATFORM_ADMIN_EMAILS`, comma-separated; `requirePlatformAdmin()` promotes a listed user into the column the first time it runs, and throws `"Insufficient permissions"` for anyone with neither. The allowlist counts a verified address only; on a development machine with no email provider, verify through the link the console provider logs, or run `intelligo admin grant <email>`, which writes the column directly. Never gate a cross-workspace surface on `owner`: every signup owns a workspace.

`PLATFORM_ADMIN_REQUIRE_2FA=true` holds the console to admins who have turned two-step sign-in on: one without it is refused, and promoted only once they have it.

Impersonation goes through `startImpersonation({ targetUserId, reason })` and `stopImpersonation({ targetUserId })` from `@intelligo-dev/admin`. Starting requires a platform admin and a reason, writes the audit event first and aborts if it cannot be written, lasts at most 30 minutes, and refuses another admin as the target; stopping is audited too. `impersonateUser` in `@intelligo-dev/auth` verifies the caller is a platform admin and the target is not, but writes no audit event, so call the admin functions instead.

## Next

- [Plans and features](/docs/guides/plans-and-features) — seat counts and workspace limits per plan
- [Composition root](/docs/concepts/composition-root) — where ports are bound
- [Environment](/docs/getting-started/environment) — OAuth, email and admin variables
