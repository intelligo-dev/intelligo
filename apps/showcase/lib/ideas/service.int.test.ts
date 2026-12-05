import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { IdeaCard } from "./card";

/**
 * Against a real database: TEST_PG_URL names one with the framework's and
 * this app's migrations applied (`pnpm db:migrate`).
 */
const url = process.env.TEST_PG_URL;

const card = (title: string, score = 60): IdeaCard => ({
  title,
  oneLiner: `${title} in one line`,
  problem: { statement: "A real problem", evidence: [] },
  icp: { segment: "Solo dentists", size: "", whereTheyAre: "" },
  competitors: [],
  wedge: "Narrow",
  mvpScope: { in: ["one thing"], out: [] },
  pricing: {
    model: "per seat",
    tiers: [{ name: "Pro", priceMicros: 20_000_000 }],
  },
  usage: {
    actionsPerUserMonth: 100,
    inputTokensPerAction: 2_000,
    outputTokensPerAction: 500,
  },
  risks: [],
  assumptions: [],
  verdict: "go",
  score,
});

describe.skipIf(!url)("ideas service", () => {
  let service: typeof import("./service");
  let db: typeof import("@intelligo-dev/core/db").db;
  const suffix = crypto.randomUUID().slice(0, 8);
  const a = { workspaceId: `ws-a-${suffix}`, userId: `user-a-${suffix}` };
  const b = { workspaceId: `ws-b-${suffix}`, userId: `user-b-${suffix}` };

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.resetModules();
    service = await import("./service");
    ({ db } = await import("@intelligo-dev/core/db"));
    const { organization, users } =
      await import("@intelligo-dev/core/db/schema");
    for (const actor of [a, b]) {
      await db.insert(users).values({
        id: actor.userId,
        email: `${actor.userId}@example.test`,
        name: actor.userId,
      });
      await db
        .insert(organization)
        .values({ id: actor.workspaceId, name: actor.workspaceId });
    }
  });

  afterAll(async () => {
    if (!db) return;
    const { organization, users } =
      await import("@intelligo-dev/core/db/schema");
    const { inArray } = await import("drizzle-orm");
    await db
      .delete(organization)
      .where(inArray(organization.id, [a.workspaceId, b.workspaceId]));
    await db.delete(users).where(inArray(users.id, [a.userId, b.userId]));
  });

  it("keeps one workspace's ideas out of another's", async () => {
    const idea = await service.createIdea(a, card("Dental notes"), {
      source: "chat",
    });
    expect(await service.getIdea(b.workspaceId, idea.id)).toBeNull();
    expect((await service.listIdeas(b.workspaceId)).total).toBe(0);
    await expect(service.setStage(b, idea.id, "killed")).rejects.toThrow(
      "not_found"
    );
    await expect(service.deleteIdea(b, idea.id)).rejects.toThrow("not_found");
    expect((await service.getIdea(a.workspaceId, idea.id))?.stage).toBe(
      "exploring"
    );
  });

  it("versions a card and adds up what each version cost", async () => {
    const idea = await service.createIdea(a, card("Versioned"), {
      source: "chat",
      providerCostMicros: 900,
    });
    const next = await service.addVersion(a, idea.id, card("Versioned", 80), {
      source: "manual",
      providerCostMicros: 100,
    });
    expect(next.version).toBe(2);
    expect(next.score).toBe(80);
    expect(next.providerCostMicros).toBe(1_000);
    const versions = await service.listVersions(a.workspaceId, idea.id);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
  });

  it("filters, searches and pages the list", async () => {
    await service.createIdea(a, card("Plumber quotes 100%", 90), {
      source: "chat",
    });
    const found = await service.listIdeas(a.workspaceId, { search: "100%" });
    expect(found.rows.map((r) => r.title)).toEqual(["Plumber quotes 100%"]);
    const sorted = await service.listIdeas(a.workspaceId, {
      sort: "score",
      order: "desc",
      pageSize: 1,
    });
    expect(sorted.rows).toHaveLength(1);
    expect(sorted.total).toBeGreaterThanOrEqual(3);
    expect(sorted.rows[0]!.score).toBe(90);
  });

  it("shares by an unguessable token and revokes it", async () => {
    const idea = await service.createIdea(a, card("Shared"), {
      source: "chat",
    });
    const shared = await service.setVisibility(a, idea.id, "link");
    expect(shared.shareToken).toMatch(/^[\w-]{24}$/);
    expect((await service.getSharedIdea(shared.shareToken!))?.id).toBe(idea.id);
    await service.setVisibility(a, idea.id, "workspace");
    expect(await service.getSharedIdea(shared.shareToken!)).toBeNull();
  });

  describe("reports of a shared card", () => {
    const shared = async (title: string) => {
      const idea = await service.createIdea(a, card(title), { source: "chat" });
      const { shareToken } = await service.setVisibility(a, idea.id, "link");
      return { id: idea.id, token: shareToken! };
    };
    const open = async (ideaId: string) => {
      const { ideaReports } = await import("../db/schema");
      const { and, eq, isNull } = await import("drizzle-orm");
      return (
        await db
          .select()
          .from(ideaReports)
          .where(
            and(eq(ideaReports.ideaId, ideaId), isNull(ideaReports.resolvedAt))
          )
      ).length;
    };
    const audited = async (ideaId: string) => {
      const { sql } = await import("drizzle-orm");
      const { rows } = await db.execute(
        sql`SELECT 1 FROM audit_events
             WHERE resource_id = ${ideaId} AND action = 'idea.reported'`
      );
      return rows.length;
    };

    it("keeps one open report per reader", async () => {
      const idea = await shared("Reported twice");
      const report = { reason: "spam" as const, reporterId: b.userId };
      await service.reportIdea(idea.token, report);
      await service.reportIdea(idea.token, report);
      expect(await open(idea.id)).toBe(1);
    });

    it("keeps a card's open reports to a handful and tells its workspace once", async () => {
      const idea = await shared("Reported often");
      for (let n = 0; n < service.MAX_OPEN_REPORTS + 3; n++) {
        await service.reportIdea(idea.token, { reason: "spam" });
      }
      expect(await open(idea.id)).toBe(service.MAX_OPEN_REPORTS);
      expect(await audited(idea.id)).toBe(1);
    });

    it("refuses reports past the deployment's hourly allowance", async () => {
      const idea = await shared("Reported in a burst");
      const limited = () =>
        service.reportIdea(
          idea.token,
          { reason: "spam" },
          { perHour: 2, subject: `test-${suffix}` }
        );
      await limited();
      await limited();
      await expect(limited()).rejects.toMatchObject({ code: "rate_limited" });
    });
  });

  it("lists in the gallery only what is public, featured and not hidden", async () => {
    const idea = await service.createIdea(a, card("Gallery"), {
      source: "chat",
    });
    await service.setVisibility(a, idea.id, "public");
    const gallery = () =>
      service.listGallery(100).then((rows) => rows.map((r) => r.id));
    expect(await gallery()).not.toContain(idea.id);
    await service.moderateIdea(a.userId, idea.id, "feature");
    expect(await gallery()).toContain(idea.id);
    await service.moderateIdea(a.userId, idea.id, "hide");
    expect(await gallery()).not.toContain(idea.id);
  });
});
