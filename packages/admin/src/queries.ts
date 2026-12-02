import "server-only";

/**
 * Admin read models. Cross-tenant by design: each checks that a platform
 * admin is asking, and the page calls `requireAdmin` first to record the
 * visit. They read through the owning packages' APIs
 * where those exist, so the console never redefines what an execution is.
 */

import { db } from "@intelligo-dev/core/db";

import { assertPlatformAdmin } from "./gate";
import { organization, users } from "@intelligo-dev/core/db/schema";
import { executions, findStaleExecutions } from "@intelligo-dev/executions";
import { PLATFORM_ADMIN_ROLE } from "@intelligo-dev/auth";
import {
  countAuditEvents as countEvents,
  queryAuditEvents as readAuditEvents,
} from "@intelligo-dev/audit";
import {
  listFailedJobs as readFailedJobs,
  retryJob,
} from "@intelligo-dev/jobs";
import { desc, eq, gte, sql } from "drizzle-orm";
import { money, type Money } from "@intelligo-dev/core/money";

export type PlatformOverview = {
  workspaces: number;
  users: number;
  executions24h: number;
  failed24h: number;
  refused24h: number;
  /**
   * What the platform charged, one entry per currency in play. A
   * deployment bills in one, but the platform console is above them
   * all, and summing two currencies into one number is how a ledger
   * starts lying.
   */
  charged24h: Money[];
};

/**
 * Platform-wide counters for the last 24 hours.
 *
 * Refusals are surfaced next to failures on purpose: a spike in
 * refusals is a pricing or provisioning problem that looks like
 * nothing in an error dashboard.
 */
export async function getPlatformOverview(): Promise<PlatformOverview> {
  await assertPlatformAdmin();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [[workspaceCount], [userCount], statusRows] = await Promise.all([
    db.select({ n: sql<number>`count(*)` }).from(organization),
    db.select({ n: sql<number>`count(*)` }).from(users),
    db
      .select({
        status: executions.status,
        currency: executions.currency,
        n: sql<number>`count(*)`,
        chargedMicros: sql<string>`coalesce(sum(${executions.chargedMicros}), 0)`,
      })
      .from(executions)
      .where(gte(executions.startedAt, since))
      .groupBy(executions.status, executions.currency),
  ]);

  // A status arrives once per currency; the counts fold together.
  const byStatus = new Map<string, { n: number }>();
  for (const r of statusRows) {
    byStatus.set(r.status, {
      n: (byStatus.get(r.status)?.n ?? 0) + Number(r.n),
    });
  }
  const total = statusRows.reduce((sum, r) => sum + Number(r.n), 0);

  const micros = new Map<string, number>();
  for (const r of statusRows) {
    if (!r.currency) continue;
    // `sum()` of a bigint column arrives as a string.
    const amount = Number(r.chargedMicros ?? 0);
    if (amount === 0) continue;
    micros.set(r.currency, (micros.get(r.currency) ?? 0) + amount);
  }

  return {
    workspaces: Number(workspaceCount?.n ?? 0),
    users: Number(userCount?.n ?? 0),
    executions24h: total,
    failed24h: byStatus.get("failed")?.n ?? 0,
    refused24h: byStatus.get("refused")?.n ?? 0,
    charged24h: [...micros].map(([code, amount]) => money(amount, code)),
  };
}

export type WorkspaceRow = {
  id: string;
  name: string;
  slug: string | null;
  createdAt: Date;
};

export async function listWorkspaces(limit = 50): Promise<WorkspaceRow[]> {
  await assertPlatformAdmin();
  return db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      createdAt: organization.createdAt,
    })
    .from(organization)
    .orderBy(desc(organization.createdAt))
    .limit(Math.min(limit, 200));
}

export type UserRow = {
  id: string;
  email: string;
  name: string | null;
  /** Platform role, if any — admins cannot be impersonated. */
  role: string | null;
};

/**
 * Recently created users, for support workflows.
 *
 * Platform admins are excluded: Better-Auth refuses to impersonate one
 * anyway (`allowImpersonatingAdmins: false`), and offering the choice
 * only produces a confusing failure.
 */
export async function listUsers(limit = 50): Promise<UserRow[]> {
  await assertPlatformAdmin();
  // Filtered in SQL, before the limit, so the page is full of users
  // who can be impersonated.
  return db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
    })
    .from(users)
    .where(
      sql`coalesce(${users.role}, '') NOT LIKE ${`%${PLATFORM_ADMIN_ROLE}%`}`
    )
    .orderBy(desc(users.createdAt))
    .limit(Math.min(limit, 200));
}

/**
 * Executions stuck in a non-terminal state — the operational signal
 * that usage was consumed and never charged. Cross-tenant, because
 * the question "is settlement broken right now" is platform-wide.
 */
export async function listUnsettledExecutions(olderThanMs = 600_000) {
  await assertPlatformAdmin();
  return findStaleExecutions(new Date(Date.now() - olderThanMs));
}

/** Recent executions for one workspace — the support-ticket view. */
export async function listWorkspaceExecutions(workspaceId: string, limit = 50) {
  await assertPlatformAdmin();
  return db
    .select()
    .from(executions)
    .where(eq(executions.workspaceId, workspaceId))
    .orderBy(desc(executions.startedAt))
    .limit(Math.min(limit, 200));
}

/** The audit trail, across tenants. */
export async function queryAuditEvents(
  ...args: Parameters<typeof readAuditEvents>
): ReturnType<typeof readAuditEvents> {
  await assertPlatformAdmin();
  return readAuditEvents(...args);
}

/** How many audit events match, across tenants, for paging. */
export async function countAuditEvents(
  ...args: Parameters<typeof countEvents>
): ReturnType<typeof countEvents> {
  await assertPlatformAdmin();
  return countEvents(...args);
}

/** Jobs that exhausted their attempts, across tenants. */
export async function listFailedJobs(
  ...args: Parameters<typeof readFailedJobs>
): ReturnType<typeof readFailedJobs> {
  await assertPlatformAdmin();
  return readFailedJobs(...args);
}

/**
 * Puts a failed job back in the queue. False when it is no longer
 * failed, or another job already holds its dedupe key.
 */
export async function retryFailedJob(id: string): Promise<boolean> {
  await assertPlatformAdmin();
  return retryJob(id);
}
