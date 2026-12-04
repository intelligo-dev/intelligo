/**
 * GET /api/health: whether this instance can serve a request.
 *
 * For a load balancer, a container's readiness probe or an uptime
 * monitor. Open to anyone, so it says one word and nothing else: `ok`
 * when the process is up and the database answers within two seconds,
 * `unavailable` (503) when it does not. What is wrong, and everything
 * else worth knowing, is at /api/health/detail, behind the cron secret.
 *
 * This file is yours.
 */

import { sql } from "drizzle-orm";

import { db } from "@intelligo-dev/core/db";

export const dynamic = "force-dynamic";

/** A database that takes longer than this is not serving requests either. */
const PROBE_TIMEOUT_MS = 2_000;

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("The database did not answer in time.")),
          PROBE_TIMEOUT_MS
        );
      }),
    ]);
    return Response.json({ status: "ok" }, { headers: NO_STORE });
  } catch {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: NO_STORE }
    );
  } finally {
    clearTimeout(timer);
  }
}
