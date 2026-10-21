/**
 * Tables this application owns. The framework's tables arrive with
 * `@intelligo-dev/core` and its own migration chain; these are applied
 * after it by `pnpm db:migrate` (see drizzle.config.ts).
 */

import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  conversations,
  organization,
  users,
} from "@intelligo-dev/core/db/schema";

import type { IdeaCard } from "@/lib/ideas/card";

export const IDEA_STAGES = [
  "exploring",
  "validated",
  "building",
  "killed",
] as const;
export type IdeaStage = (typeof IDEA_STAGES)[number];

/**
 * Who can read an idea: its workspace, anyone holding the link, or anyone
 * at all (listed in the gallery once an operator features it).
 */
export const IDEA_VISIBILITIES = ["workspace", "link", "public"] as const;
export type IdeaVisibility = (typeof IDEA_VISIBILITIES)[number];

export const ideas = pgTable(
  "ideas",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    oneLiner: text("one_liner").notNull(),
    stage: text("stage").$type<IdeaStage>().notNull().default("exploring"),
    verdict: text("verdict").$type<IdeaCard["verdict"]>().notNull(),
    score: integer("score").notNull(),
    /** The latest version's card. */
    card: jsonb("card").$type<IdeaCard>().notNull(),
    version: integer("version").notNull().default(1),
    tags: text("tags").array().notNull().default([]),
    conversationId: text("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    visibility: text("visibility")
      .$type<IdeaVisibility>()
      .notNull()
      .default("workspace"),
    /** The unguessable part of the link or public URL; null while private. */
    shareToken: text("share_token").unique(),
    featured: boolean("featured").notNull().default(false),
    /** Set by an operator acting on a report; a hidden idea is never public. */
    hiddenAt: timestamp("hidden_at"),
    /** What writing every version of this card cost the provider, USD micros. */
    providerCostMicros: bigint("provider_cost_micros", { mode: "number" })
      .notNull()
      .default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("ideas_workspace_updated_idx").on(table.workspaceId, table.updatedAt),
    index("ideas_public_idx").on(
      table.visibility,
      table.featured,
      table.hiddenAt
    ),
  ]
);

export const IDEA_VERSION_SOURCES = ["chat", "manual", "research"] as const;
export type IdeaVersionSource = (typeof IDEA_VERSION_SOURCES)[number];

export const ideaVersions = pgTable(
  "idea_versions",
  {
    id: text("id").primaryKey(),
    ideaId: text("idea_id")
      .notNull()
      .references(() => ideas.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    card: jsonb("card").$type<IdeaCard>().notNull(),
    source: text("source").$type<IdeaVersionSource>().notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    providerCostMicros: bigint("provider_cost_micros", { mode: "number" })
      .notNull()
      .default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idea_versions_idea_version_idx").on(
      table.ideaId,
      table.version
    ),
  ]
);

export const REPORT_REASONS = ["spam", "abuse", "personal_data", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** A reader's report of a public card, for an operator to resolve. */
export const ideaReports = pgTable("idea_reports", {
  id: text("id").primaryKey(),
  ideaId: text("idea_id")
    .notNull()
    .references(() => ideas.id, { onDelete: "cascade" }),
  reason: text("reason").$type<ReportReason>().notNull(),
  note: text("note"),
  reporterId: text("reporter_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at"),
});

/**
 * What this deployment's model calls cost the provider per UTC day, in USD
 * micros: `spent` once a run settles, `held` for runs admitted and still
 * going. Admission refuses a run whose worst case would cross the daily or
 * the total cap, so the caps hold under concurrency.
 */
export const spendDaily = pgTable("spend_daily", {
  day: date("day", { mode: "string" }).primaryKey(),
  spentMicros: bigint("spent_micros", { mode: "number" }).notNull().default(0),
  heldMicros: bigint("held_micros", { mode: "number" }).notNull().default(0),
});

/** One admitted run's hold, released or settled exactly once. */
export const spendHolds = pgTable("spend_holds", {
  requestId: text("request_id").primaryKey(),
  day: date("day", { mode: "string" }).notNull(),
  model: text("model").notNull(),
  heldMicros: bigint("held_micros", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/**
 * Grounded web searches run per UTC day, across every workspace: the
 * provider's free daily allowance is per project, so the counter is too.
 */
export const searchQuotaDaily = pgTable("search_quota_daily", {
  day: date("day", { mode: "string" }).primaryKey(),
  count: integer("count").notNull().default(0),
});
