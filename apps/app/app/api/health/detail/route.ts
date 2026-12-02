/**
 * GET /api/health/detail: every integration check, as JSON.
 *
 * The checks the admin console's health page shows: the database (its
 * round trip, and that it keeps time in UTC), the job queue, execution
 * settlement, and whatever `registerIntegrationProbe` adds in
 * lib/intelligo.ts. 503 when any is `down`, so a monitor can alert on
 * the status alone.
 *
 * Behind `Authorization: Bearer $CRON_SECRET`, as the scheduled routes
 * are: the rows carry raw error messages and platform-wide counts.
 *
 *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
 *     https://your-app.example/api/health/detail
 *
 * This file is yours.
 */

import { runIntegrationProbes } from "@intelligo-dev/admin";
import { withCronSecret } from "@intelligo-dev/next/route";

import { composeIntelligo } from "@/lib/intelligo";

export const dynamic = "force-dynamic";

export const GET = withCronSecret(async () => {
  composeIntelligo();
  const checks = await runIntegrationProbes();
  const down = checks.some((check) => check.status === "down");
  return Response.json(
    { status: down ? "down" : "ok", checks },
    { status: down ? 503 : 200, headers: { "Cache-Control": "no-store" } }
  );
});
