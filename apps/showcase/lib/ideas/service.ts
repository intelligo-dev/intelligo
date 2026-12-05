import "server-only";

import { randomBytes } from "node:crypto";

import { recordAuditEvent } from "@intelligo-dev/audit";
import { checkRateLimit } from "@intelligo-dev/billing";
import { db } from "@intelligo-dev/core/db";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { ideaReports, ideas, ideaVersions } from "@/lib/db/schema";

import type { IdeaCard } from "./card";
import type {
  IdeaListQuery,
  IdeaStage,
  IdeaVersionSource,
  IdeaVisibility,
  ReportReason,
} from "./service-types";

/**
 * Ideas and their versions. Every read and write is scoped to the caller's
 * workspace; the transports resolve and gate the actor before calling in.
 */

export type Actor = { workspaceId: string; userId: string };
export type Idea = typeof ideas.$inferSelect;
export type IdeaVersion = typeof ideaVersions.$inferSelect;

export class IdeaServiceError extends Error {
  constructor(readonly code: "not_found" | "invalid" | "rate_limited") {
    super(code);
    this.name = "IdeaServiceError";
  }
}

/** A card keeps this many versions; the oldest go first. */
export const MAX_VERSIONS = 50;

const newId = () => crypto.randomUUID();
const newToken = () => randomBytes(18).toString("base64url");

const scoped = (workspaceId: string, id: string) =>
  and(eq(ideas.workspaceId, workspaceId), eq(ideas.id, id));

export async function createIdea(
  actor: Actor,
  card: IdeaCard,
  options: {
    source: IdeaVersionSource;
    conversationId?: string | null;
    providerCostMicros?: number;
  }
): Promise<Idea> {
  const id = newId();
  const cost = options.providerCostMicros ?? 0;
  const [idea] = await db
    .insert(ideas)
    .values({
      id,
      workspaceId: actor.workspaceId,
      createdBy: actor.userId,
      title: card.title,
      oneLiner: card.oneLiner,
      verdict: card.verdict,
      score: card.score,
      card,
      conversationId: options.conversationId ?? null,
      providerCostMicros: cost,
    })
    .returning();
  await db.insert(ideaVersions).values({
    id: newId(),
    ideaId: id,
    workspaceId: actor.workspaceId,
    version: 1,
    card,
    source: options.source,
    createdBy: actor.userId,
    providerCostMicros: cost,
  });
  await audit(actor, "idea.created", id, { source: options.source });
  return idea!;
}

export async function addVersion(
  actor: Actor,
  ideaId: string,
  card: IdeaCard,
  options: { source: IdeaVersionSource; providerCostMicros?: number }
): Promise<Idea> {
  const cost = options.providerCostMicros ?? 0;
  const [idea] = await db
    .update(ideas)
    .set({
      title: card.title,
      oneLiner: card.oneLiner,
      verdict: card.verdict,
      score: card.score,
      card,
      version: sql`${ideas.version} + 1`,
      providerCostMicros: sql`${ideas.providerCostMicros} + ${cost}`,
      updatedAt: new Date(),
    })
    .where(scoped(actor.workspaceId, ideaId))
    .returning();
  if (!idea) throw new IdeaServiceError("not_found");
  await db.insert(ideaVersions).values({
    id: newId(),
    ideaId,
    workspaceId: actor.workspaceId,
    version: idea.version,
    card,
    source: options.source,
    createdBy: actor.userId,
    providerCostMicros: cost,
  });
  await db
    .delete(ideaVersions)
    .where(
      and(
        eq(ideaVersions.ideaId, ideaId),
        sql`${ideaVersions.version} <= ${idea.version - MAX_VERSIONS}`
      )
    );
  await audit(actor, "idea.updated", ideaId, {
    source: options.source,
    version: idea.version,
  });
  return idea;
}

export async function getIdea(
  workspaceId: string,
  id: string
): Promise<Idea | null> {
  const [idea] = await db.select().from(ideas).where(scoped(workspaceId, id));
  return idea ?? null;
}

export async function listVersions(
  workspaceId: string,
  ideaId: string
): Promise<IdeaVersion[]> {
  return db
    .select()
    .from(ideaVersions)
    .where(
      and(
        eq(ideaVersions.workspaceId, workspaceId),
        eq(ideaVersions.ideaId, ideaId)
      )
    )
    .orderBy(desc(ideaVersions.version));
}

const SORT_COLUMNS = {
  updated: ideas.updatedAt,
  created: ideas.createdAt,
  score: ideas.score,
  title: ideas.title,
} as const;

/** Escapes LIKE's wildcards so a search for "50%" means fifty percent. */
const likePattern = (text: string) =>
  `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function listIdeas(
  workspaceId: string,
  query: IdeaListQuery = {}
): Promise<{ rows: Idea[]; total: number }> {
  const filters: SQL[] = [eq(ideas.workspaceId, workspaceId)];
  const search = query.search?.trim();
  if (search) {
    filters.push(
      or(
        ilike(ideas.title, likePattern(search)),
        ilike(ideas.oneLiner, likePattern(search))
      )!
    );
  }
  if (query.stages?.length) filters.push(inArray(ideas.stage, query.stages));
  if (query.verdicts?.length)
    filters.push(inArray(ideas.verdict, query.verdicts));
  const where = and(...filters);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
  const page = Math.max(1, query.page ?? 1);
  const column = SORT_COLUMNS[query.sort ?? "updated"];
  const order = query.order === "asc" ? asc(column) : desc(column);
  const [rows, [totals]] = await Promise.all([
    db
      .select()
      .from(ideas)
      .where(where)
      .orderBy(order, desc(ideas.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(ideas).where(where),
  ]);
  return { rows, total: totals?.total ?? 0 };
}

/** Ideas whose title matches, for the agent's lookup and `@` mentions. */
export async function searchIdeas(
  workspaceId: string,
  text: string,
  limit = 8
): Promise<Pick<Idea, "id" | "title" | "stage" | "verdict" | "score">[]> {
  const search = text.trim();
  return db
    .select({
      id: ideas.id,
      title: ideas.title,
      stage: ideas.stage,
      verdict: ideas.verdict,
      score: ideas.score,
    })
    .from(ideas)
    .where(
      and(
        eq(ideas.workspaceId, workspaceId),
        search ? ilike(ideas.title, likePattern(search)) : undefined
      )
    )
    .orderBy(desc(ideas.updatedAt))
    .limit(limit);
}

export async function setStage(
  actor: Actor,
  id: string,
  stage: IdeaStage
): Promise<Idea> {
  const [idea] = await db
    .update(ideas)
    .set({ stage, updatedAt: new Date() })
    .where(scoped(actor.workspaceId, id))
    .returning();
  if (!idea) throw new IdeaServiceError("not_found");
  await audit(actor, "idea.stage_changed", id, { stage });
  return idea;
}

export async function setVisibility(
  actor: Actor,
  id: string,
  visibility: IdeaVisibility
): Promise<Idea> {
  const current = await getIdea(actor.workspaceId, id);
  if (!current) throw new IdeaServiceError("not_found");
  // Back to the workspace revokes the link; sharing again issues a new one.
  const shareToken =
    visibility === "workspace" ? null : (current.shareToken ?? newToken());
  const [idea] = await db
    .update(ideas)
    .set({
      visibility,
      shareToken,
      featured: visibility === "public" ? current.featured : false,
      updatedAt: new Date(),
    })
    .where(scoped(actor.workspaceId, id))
    .returning();
  await audit(
    actor,
    visibility === "workspace" ? "idea.unshared" : "idea.shared",
    id,
    { visibility }
  );
  return idea!;
}

export async function deleteIdea(actor: Actor, id: string): Promise<void> {
  const deleted = await db
    .delete(ideas)
    .where(scoped(actor.workspaceId, id))
    .returning({ id: ideas.id });
  if (deleted.length === 0) throw new IdeaServiceError("not_found");
  await audit(actor, "idea.deleted", id);
}

const readable = and(
  inArray(ideas.visibility, ["link", "public"]),
  isNull(ideas.hiddenAt)
);

/** A shared idea by its token, for readers outside the workspace. */
export async function getSharedIdea(token: string): Promise<Idea | null> {
  if (!token || token.length > 64) return null;
  const [idea] = await db
    .select()
    .from(ideas)
    .where(and(eq(ideas.shareToken, token), readable));
  return idea ?? null;
}

/** Public ideas an operator featured, for the landing page and gallery. */
export async function listGallery(limit = 24): Promise<Idea[]> {
  return db
    .select()
    .from(ideas)
    .where(
      and(
        eq(ideas.visibility, "public"),
        eq(ideas.featured, true),
        isNull(ideas.hiddenAt)
      )
    )
    .orderBy(desc(ideas.score), desc(ideas.updatedAt))
    .limit(limit);
}

/** A card waits for an operator with at most this many open reports. */
export const MAX_OPEN_REPORTS = 5;

/** Reports this deployment takes in an hour, from everyone together. */
const REPORTS_PER_HOUR = 60;

/**
 * A reader's report of a shared card. Reading a shared card needs no
 * account, so neither does reporting one, and what a report writes is
 * bounded instead: the deployment takes so many an hour, a reader has
 * one open report per card, a card holds a handful of open reports (a
 * card already waiting for an operator gains nothing from more), and
 * the card's workspace is told once, by the first.
 */
export async function reportIdea(
  token: string,
  report: { reason: ReportReason; note?: string; reporterId?: string | null },
  allowance: { perHour: number; subject: string } = {
    perHour: REPORTS_PER_HOUR,
    subject: "idea-reports",
  }
): Promise<void> {
  const idea = await getSharedIdea(token);
  if (!idea) throw new IdeaServiceError("not_found");

  const rate = await checkRateLimit(allowance.subject, {
    limit: allowance.perHour,
    windowMs: 60 * 60 * 1000,
    endpoint: "idea-report",
  });
  if (!rate.allowed) throw new IdeaServiceError("rate_limited");

  const waiting = await db
    .select({ reporterId: ideaReports.reporterId })
    .from(ideaReports)
    .where(and(eq(ideaReports.ideaId, idea.id), isNull(ideaReports.resolvedAt)))
    .limit(MAX_OPEN_REPORTS);
  const reporterId = report.reporterId ?? null;
  if (
    waiting.length >= MAX_OPEN_REPORTS ||
    (reporterId !== null && waiting.some((w) => w.reporterId === reporterId))
  ) {
    return;
  }

  await db.insert(ideaReports).values({
    id: newId(),
    ideaId: idea.id,
    reason: report.reason,
    note: report.note?.slice(0, 500) || null,
    reporterId,
  });
  if (waiting.length > 0) return;
  await recordAuditEvent({
    workspaceId: idea.workspaceId,
    actorId: reporterId,
    action: "idea.reported",
    resourceKind: "idea",
    resourceId: idea.id,
    metadata: { reason: report.reason },
  });
}

/** An operator's moderation: hide a public card, or feature it. */
export async function moderateIdea(
  operatorId: string,
  id: string,
  action: "hide" | "unhide" | "feature" | "unfeature"
): Promise<void> {
  const patch =
    action === "hide"
      ? { hiddenAt: new Date(), featured: false }
      : action === "unhide"
        ? { hiddenAt: null }
        : { featured: action === "feature" };
  const [idea] = await db
    .update(ideas)
    .set(patch)
    .where(eq(ideas.id, id))
    .returning({ workspaceId: ideas.workspaceId });
  if (!idea) throw new IdeaServiceError("not_found");
  await db
    .update(ideaReports)
    .set({ resolvedAt: new Date() })
    .where(and(eq(ideaReports.ideaId, id), isNull(ideaReports.resolvedAt)));
  await recordAuditEvent({
    workspaceId: idea.workspaceId,
    actorId: operatorId,
    actorKind: "support",
    action: `idea.${action}`,
    resourceKind: "idea",
    resourceId: id,
  });
}

export type ModerationRow = Pick<
  Idea,
  | "id"
  | "title"
  | "oneLiner"
  | "visibility"
  | "featured"
  | "hiddenAt"
  | "shareToken"
  | "score"
  | "updatedAt"
> & { openReports: number };

/**
 * For the operator, across workspaces: every public card, and any shared
 * card with an open report, the reported ones first.
 */
export async function listModerationQueue(
  limit = 100
): Promise<ModerationRow[]> {
  const openReports = sql<number>`(
    select count(*)::int from ${ideaReports}
    where ${ideaReports.ideaId} = ${ideas.id} and ${ideaReports.resolvedAt} is null
  )`;
  return db
    .select({
      id: ideas.id,
      title: ideas.title,
      oneLiner: ideas.oneLiner,
      visibility: ideas.visibility,
      featured: ideas.featured,
      hiddenAt: ideas.hiddenAt,
      shareToken: ideas.shareToken,
      score: ideas.score,
      updatedAt: ideas.updatedAt,
      openReports,
    })
    .from(ideas)
    .where(or(eq(ideas.visibility, "public"), sql`${openReports} > 0`))
    .orderBy(desc(openReports), desc(ideas.updatedAt))
    .limit(limit);
}

/** Every idea's stage count in a workspace, for the board's facets. */
export async function countByStage(
  workspaceId: string
): Promise<Record<IdeaStage, number>> {
  const rows = await db
    .select({ stage: ideas.stage, total: count() })
    .from(ideas)
    .where(eq(ideas.workspaceId, workspaceId))
    .groupBy(ideas.stage);
  const counts = { exploring: 0, validated: 0, building: 0, killed: 0 };
  for (const row of rows) counts[row.stage] = row.total;
  return counts;
}

function audit(
  actor: Actor,
  action: string,
  ideaId: string,
  metadata?: Record<string, unknown>
) {
  return recordAuditEvent({
    workspaceId: actor.workspaceId,
    actorId: actor.userId,
    action,
    resourceKind: "idea",
    resourceId: ideaId,
    metadata,
  });
}
