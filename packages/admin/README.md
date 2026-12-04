# @intelligo-dev/admin

The operational console: cross-tenant queries, health probes and impersonation.

Part of [Intelligo](https://intelligo.dev), an application framework and
operational platform for vertical AI SaaS products. Every `@intelligo-dev/*`
package is released at one version and shares one database schema;
`pnpm dlx @intelligo-dev/cli create my-app` installs the set an
application needs. Documentation:
[intelligo.dev/docs/packages/admin](https://intelligo.dev/docs/packages/admin).

## Install

```bash
pnpm add @intelligo-dev/admin drizzle-orm react
```

`drizzle-orm` and `react` (19 or later) are peers.

## Use

The package owns what the console reads and who may read it: the
cross-tenant queries, the admin gate, the health probes and impersonation.
The pages, their chrome and their copy are the `admin-console` registry
item, installed as source the application owns
(`intelligo sync admin-console`): an overview, users and a workspace's
support view, revenue and costs, operations and the audit trail under
`/admin`, with a sidebar from `lib/admin-nav.ts` and the product's own
panels slotted in from `lib/admin-config.tsx`. The billing actions a support
view takes — granting a plan, adding credit, the deployment's billing
settings — live in that item, so this package stays free of a billing
dependency.

A page of the product's own uses the same reads:

```tsx
// app/[locale]/admin/signups/page.tsx
import { getSignupsByDay, requireAdmin } from "@intelligo-dev/admin";

export default async function SignupsPage() {
  await requireAdmin("admin.signups.viewed");
  const days = await getSignupsByDay({ days: 30, timeZone: "UTC" });
  return (
    <ul>
      {days.map((d) => (
        <li key={d.day}>
          {d.day}: {d.count}
        </li>
      ))}
    </ul>
  );
}
```

The reads:

- `getPlatformOverview()`, `listWorkspaces(limit)`, `listUnsettledExecutions()`;
- `listUserSummaries({ query, limit, offset })`: users, newest first, each with
  every workspace it belongs to, its role there and the workspace's plan.
  `query` matches the email, the name or a workspace's name literally (`%` and
  `_` are not wildcards); `total` counts every match for paging. Platform
  admins are listed too;
- `getWorkspace(id)` and `listWorkspaceMembers(id)` for a workspace's support
  view;
- `listPayments({ workspaceId, status, limit, offset })`: the local-payment
  ledger, each invoice's amount as `Money` with the workspace's name;
- `getSignupsByDay({ days, timeZone })`: sign-ups per calendar day in an IANA
  zone, one entry per day, the last one today;
- `queryAuditEvents(options)` and `countAuditEvents(options)`, and
  `resolveDisplayNames({ userIds, workspaceIds })` to show an event's actor and
  resource by name;
- `getRevenue()`, `getProviderCostTotal()`, `getPlanDistribution()`,
  `getUsageByModel(limit)`, `getUsageByUser(limit)`,
  `listUsageRecords(limit, offset)` and `countUsageRecords()`;
- `listWorkspaceExecutions(workspaceId, limit, offset)` and
  `countWorkspaceExecutions(workspaceId)`: a workspace's runs, newest first,
  and how many there are for paging;
- `getExecutionDetail(ref, { workspaceId })`: one run by its execution id or
  its request id, which is what a chat refusal and a trace quote. With
  `workspaceId` it answers only for a run of that workspace, and null
  otherwise;
- `listFailedJobs(limit)` and `retryFailedJob(id)`: the jobs that ran out of
  attempts, and putting one back in the queue. `retryFailedJob` answers false
  when the job is no longer failed or another job holds its dedupe key.

Each checks for itself that a platform admin is asking, so a page that forgot
the gate refuses rather than listing every tenant.

`@intelligo-dev/admin/views` holds the earlier unstyled, English-only screens,
kept for applications that mounted them; the registry item does not use them.

## The gate

Every query sits behind `requireAdmin(action, resource?)`, which checks the
platform admin role — `users.role`, a row rather than an environment variable,
and never a workspace role: every signup owns a workspace. Each call writes an
audit event with `actorKind: "support"`, so looking is on the record too.

`isPlatformAdmin()` is the same check without the audit event, for a
layout deciding between the console and a 404, or a page whose reads are not
a customer's data: it answers `false` for a missing session or role and
throws any other failure.

`requireAdminOrRefuse` is the gate for anything destructive: it refuses the
action when the audit event cannot be written. Reading a customer's data
unrecorded is bad; acting as them unrecorded leaves no answer to "who did
this".

## Impersonation

`startImpersonation({ targetUserId, reason })` swaps the caller's session for
the target's. The reason is mandatory and recorded, the audit write is part of
the contract, and another platform admin cannot be impersonated.
`stopImpersonation({ targetUserId })` ends it and records the end first, so the
trail does not depend on the happy path completing.

## Health probes

`getIntegrationHealth()` reports the database, the job queue and execution
settlement as `ok`, `degraded`, `down` or `unconfigured`, each with one line
saying what to do about it. A product adds
its own from the composition root:

```ts
import { registerIntegrationProbe } from "@intelligo-dev/admin/health";

registerIntegrationProbe({
  key: "search",
  label: "Search index",
  check: async () => ({ status: "ok", detail: "Reachable" }),
});
```

`getIntegrationHealth()` asks for a platform admin. `runIntegrationProbes()`
runs the same checks with no gate of its own, for a caller that brings one: a
route behind `withCronSecret` that a monitor polls, or a deploy script. Keep it
off pages and public routes: its rows carry raw error messages and
platform-wide counts.

`checkMaintenance({ everyMs, name })` says whether the scheduled maintenance
route is still running: `unconfigured` with no run on record, `down` once
three expected runs are missed, and `degraded` when the last run finished with
errors. It is one of the built-in rows, and is exported for a probe of your
own schedule.

## Licence

Apache-2.0
