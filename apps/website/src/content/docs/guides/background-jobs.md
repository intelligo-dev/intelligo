---
title: Background jobs
description: Put work on the Postgres queue, write its handler, drain it from a scheduled route, and retry what failed, with no Redis and no worker to host.
order: 10
---

At the end of this page a job enqueued by a Server Action runs on a schedule, retries when its handler throws, and shows up in the admin console when it runs out of attempts.

The queue is one table, `jobs`, in the framework's schema. `intelligo migrate` creates it. There is no worker process: a route of yours drains the queue when a scheduler calls it.

## Enqueue

```ts
import { enqueue } from "@intelligo-dev/jobs";

await enqueue({
  kind: "digest.send",
  workspaceId,
  payload: { userId },
});
```

`kind` names the handler. `workspaceId` is the workspace the work belongs to, or `null` for work no workspace owns. Two more fields are optional: `runAt` (not before this time) and `maxAttempts` (3 by default).

A job that must exist exactly when a row of yours does is enqueued in the same transaction. It is kept if the transaction commits and gone if it rolls back:

```ts
await db.transaction(async (tx) => {
  await tx.insert(orders).values(order);
  await enqueue({ kind: "order.confirm", payload: { id: order.id } }, { tx });
});
```

Work asked for from several places and wanted once takes a `dedupeKey`. While a job of that kind waits or runs under the key, `enqueue` adds nothing and returns that job's id:

```ts
await enqueue({ kind: "workspace.sync", workspaceId, dedupeKey: workspaceId });
```

## Write the handlers

Handlers are a map from `kind` to a function. Keep them in one file so the drain route and your tests import the same map.

```ts title="lib/jobs.ts"
import type { JobHandler } from "@intelligo-dev/jobs";

export const handlers: Record<string, JobHandler> = {
  "digest.send": async (job) => {
    await sendDigest(job.workspaceId, job.payload);
  },
  "export.build": async (job, signal) => {
    for (const chunk of chunksOf(job.payload)) {
      if (signal.aborted) throw new Error("out of time; the next attempt resumes");
      await writeChunk(chunk);
    }
  },
};
```

A handler runs once per attempt, so write it to be safe to run again. One that throws puts the job back, one more minute later per attempt. After `maxAttempts` the job is `failed` and keeps its last error. The `signal` aborts once the job has run for thirty minutes, the point at which another worker may claim it.

The job carries the `workspaceId` it was enqueued with. Scope every query in the handler by it, as you would in a route.

## Drain on a schedule

```ts title="app/api/cron/jobs/route.ts"
import { drain } from "@intelligo-dev/jobs";
import { withCronSecret } from "@intelligo-dev/next/route";

import { composeIntelligo } from "@/lib/intelligo";
import { handlers } from "@/lib/jobs";

export const maxDuration = 60;

export const GET = withCronSecret(async () => {
  composeIntelligo();
  return Response.json(
    await drain(handlers, { untilEmpty: true, deadlineMs: 45_000 })
  );
});
```

`deadlineMs` stops the drain claiming new jobs in time for the route's own limit, so no job spends an attempt it had no time for. Schedule the route beside maintenance, with the same `CRON_SECRET`. On Vercel that is one more entry under `crons` in `vercel.json`; on another host, a scheduler of your own calls it with `Authorization: Bearer $CRON_SECRET`.

In development, call it by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/jobs
```

The maintenance route prunes finished jobs but does not drain the queue, because only your app has the handlers.

## Recurring work

A handler that enqueues its own next run is a schedule:

```ts
"digest.daily": async () => {
  await sendDailyDigests();
  await enqueue({
    kind: "digest.daily",
    workspaceId: null,
    payload: {},
    runAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
},
```

## A handler that calls a model

Each attempt that calls a model is its own execution. Wrap the call with `runWithExecution` and let it mint the request id:

```ts
import { runWithExecution } from "@intelligo-dev/executions/runner";

"report.write": async (job) => {
  if (!job.workspaceId) return;
  const result = await runWithExecution(
    { executions, workspaceId: job.workspaceId, capability: "report.write", model },
    () => generateText({ model: provider(model), prompt })
  );
  await saveReport(job.id, result.text);
},
```

Do not derive the request id from the job's id: the second attempt would be refused as `request_id_taken`, because the first attempt's execution exists. A handler that must not pay twice for one piece of work records its result under the job's id and returns early when it finds one.

Work the deployment gives away takes `billTo: "platform"` in the same options: the workspace's balance is neither checked nor charged, and the run still counts against a spend cap.

## When a job fails

`listFailedJobs()` reads the jobs that ran out of attempts, newest first, and the admin console's operations page lists them with a retry button. `retryJob(id)` puts one back in the queue, due now with its attempts returned, and `retryFailedJobs({ kind })` does it for every failed job of a kind.

The [package page](/docs/packages/jobs) lists every option of `drain` and what the queue guarantees.
