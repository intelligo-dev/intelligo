# @intelligo-dev/auth

Multi-tenant authentication on Better-Auth: sign-up, workspaces, invitations and role-based access control.

Part of [Intelligo](https://intelligo.dev), an application framework and
operational platform for vertical AI SaaS products. Every `@intelligo-dev/*`
package is released at one version and shares one database schema;
`pnpm dlx @intelligo-dev/cli create my-app` installs the set an
application needs. Documentation:
[intelligo.dev/docs/packages/auth](https://intelligo.dev/docs/packages/auth).

## Install

```bash
pnpm add @intelligo-dev/auth better-auth drizzle-orm react zod
```

`better-auth`, `drizzle-orm`, `react` and `zod` are peers: the guards read the
Better-Auth instance and the database client the application already has,
and the verification and reset emails render with React.

## What it owns

Sessions and accounts, organizations as workspaces, membership roles
(`owner` / `admin` / `member`), invitations, platform-admin impersonation, and
the guards every transport starts with: `requireAuth`, `requireWorkspace`,
`requireRole`, `requirePlatformAdmin`.

The team, workspace, profile and onboarding services live here too, behind
ports the composition root binds — auth never imports billing.

## Use

```ts
import { requireWorkspace } from "@intelligo-dev/auth";

const { user, workspace, membership } = await requireWorkspace();
```

A guard that refuses throws an `AuthGuardError`; `isAuthGuardError(error)`
narrows it and `error.code` picks the status: `unauthenticated` (no session,
401), `no_workspace` (signed in, member of no workspace) or `forbidden`
(lacking the role, 403).

`impersonateUser` checks that the caller is a platform admin and that the
target is not one before it swaps the session. Products call
`startImpersonation` from `@intelligo-dev/admin`, which adds the audit event
and the mandatory reason.

`hasSessionCookie(request)` from `@intelligo-dev/auth/edge` is for an optional
optimistic redirect in a consumer's `proxy.ts`. It reads cookie presence only
and is never authorization; the scaffold does not use it.

The same entry point carries the way back after signing in. The scaffold's
`proxy.ts` calls `recordRequestedPath(request)`, which writes the path of
every request into a header it always overwrites; a server layout reads it
with `requestedPath(headers, locales)` and redirects with
`withNext("/login", path)`. `safeReturnPath(value)` is the check every
`?next=` passes before it is followed: a path on this site, or null.

Platform admin is a row (`users.role`), not an environment variable. The
allowlist in `PLATFORM_ADMIN_EMAILS` is promoted into that column on first use,
so the plugin and the guard cannot disagree. The allowlist counts a verified
address only; on a machine that verifies none, `intelligo admin grant <email>`
writes the column directly, and `intelligo admin revoke <email>` takes it away.

Workspaces and memberships change through the team and workspace services,
which apply the plan's limits and the deletion hook around Better-Auth's
organization plugin; the plugin's own mutating endpoints answer 404 over HTTP
(`SERVICE_ONLY_ORGANIZATION_PATHS`). Whatever the plan allows, one person
owns at most five workspaces until the composition root calls
`setWorkspaceCeiling(n)`; workspaces a person was invited into do not
count. The workspace made at signup is named "<name>'s Workspace" until
the composition root calls `setPersonalWorkspaceName((user) => …)`; it
runs outside any request, so it cannot read the user's locale.
`getUserInvitations()` returns each of the caller's pending invitations
with who sent it (`inviterName`, `inviterEmail`) and its `productFields`.
An invitation can carry a product's
own fields (`inviteMember({ email, role, productFields })`, a few short
strings — what the member is to the workspace, say); they are copied onto
the membership when it is accepted and read back with
`memberProductFields({ workspaceId, userId })`. Behind proxies, `AUTH_IP_HEADERS`
(headers to read the client address from, in order) and
`AUTH_TRUSTED_PROXIES` (CIDRs) let the auth rate limiter tell clients apart.

Deleting an account (`createProfileService().deleteAccount`) schedules it:
it is refused while the user is the only owner of a workspace other people
belong to, and the workspaces they own alone are deleted with it. Until the
grace period ends — `ACCOUNT_DELETION_GRACE_DAYS`, 30 by default — signing
in leads to a restore screen (`getPendingDeletion`, `restoreAccount`);
every other guard treats that session as signed out. After it,
`purgeDeletedAccounts`, called from the maintenance route, deletes the
account and erases the user from the memory audit.

`@intelligo-dev/auth/testing` is for an app's integration tests.
`createTestWorkspace(prefix)` signs two users up through Better-Auth and has
the second join the first one's workspace by invitation; `asActor(actor, fn)`
runs a call as one of them. `leaks(outcome, victim, args)` lists what of
another workspace's is in an answer, and `fingerprintRows(workspace)` hashes
every row reachable from a workspace, in every table that names one, so a
test can assert that nothing moved. `dropTestWorkspaces` removes them.

```ts
import {
  asActor,
  createTestWorkspace,
  leaks,
} from "@intelligo-dev/auth/testing";

const mine = await createTestWorkspace(`mine-${Date.now()}`);
const theirs = await createTestWorkspace(`theirs-${Date.now()}`);
const outcome = await asActor(mine.owner, () => listOrders(theirs.workspaceId));
expect(leaks(outcome, theirs, [theirs.workspaceId])).toEqual([]);
```

## Licence

Apache-2.0
