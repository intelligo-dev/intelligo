/**
 * The wait for a workspace's lock, bounded. Every admission, extension
 * and settlement of a workspace takes one advisory lock; a transaction
 * that stalls while holding it makes each later one wait on a pooled
 * connection, and enough of them leave no connection for anything else.
 * With a timeout set, the wait ends and the request is told to come
 * back.
 *
 * Runs against a real database when TEST_PG_URL is set. DATABASE_URL
 * must point at the same database.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

import { getBillingSettings } from "../billing-settings";
import { extendReservation, reserveQuota } from "../quota";
import { setWorkspaceLockTimeout } from "../workspace-lock";

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

d("a workspace lock that is held (integration)", () => {
  const holder = new Client({ connectionString: PG_URL });
  const workspaceId = `lock-ws-${Date.now()}`;

  beforeAll(async () => {
    await holder.connect();
  });

  afterEach(async () => {
    setWorkspaceLockTimeout(null);
    await holder.query("ROLLBACK").catch(() => {});
  });

  afterAll(async () => {
    await holder.end();
  });

  async function hold() {
    await holder.query("BEGIN");
    await holder.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      workspaceId,
    ]);
  }

  it("refuses admission as busy, with when to come back, instead of waiting", async () => {
    const { currency } = await getBillingSettings();
    setWorkspaceLockTimeout(150);
    await hold();
    const before = Date.now();

    const admission = await reserveQuota(workspaceId, {
      amount: money(1_000_000, currency),
      requestId: crypto.randomUUID(),
    });

    expect(admission).toMatchObject({
      allowed: false,
      code: "workspace_busy",
    });
    expect(admission.retryAt!.getTime()).toBeGreaterThan(before);
    expect(Date.now() - before).toBeLessThan(2_000);
  }, 5_000);

  it("refuses a hold extension the same way", async () => {
    setWorkspaceLockTimeout(150);
    await hold();

    const extension = await extendReservation(workspaceId, {
      requestId: crypto.randomUUID(),
    });

    expect(extension).toMatchObject({
      allowed: false,
      code: "workspace_busy",
    });
  }, 5_000);

  it("decides as usual once the lock is free", async () => {
    const { currency } = await getBillingSettings();
    setWorkspaceLockTimeout(150);

    const admission = await reserveQuota(workspaceId, {
      amount: money(1_000_000, currency),
      requestId: crypto.randomUUID(),
    });

    expect(admission.code).not.toBe("workspace_busy");
  }, 5_000);

  it("leaves the timeout to its own transaction", async () => {
    const { currency } = await getBillingSettings();
    setWorkspaceLockTimeout(150);
    await reserveQuota(workspaceId, {
      amount: money(1_000_000, currency),
      requestId: crypto.randomUUID(),
    });

    const { db } = await import("@intelligo-dev/core/db");
    const { sql } = await import("drizzle-orm");
    const result = await db.execute(sql`SHOW lock_timeout`);
    expect(result.rows[0]).toEqual({ lock_timeout: "0" });
  }, 5_000);
});
