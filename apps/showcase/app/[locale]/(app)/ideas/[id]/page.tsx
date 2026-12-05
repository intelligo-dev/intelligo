import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { queryAuditEvents } from "@intelligo-dev/audit";
import { requireWorkspace } from "@intelligo-dev/auth";

import { IdeaDetail, type VersionView } from "@/components/ideas/idea-detail";
import { composeIntelligo } from "@/lib/intelligo";
import { BASELINE_CAPABILITIES, mapToIntelligo } from "@/lib/ideas/build-map";
import { cardToMarkdown } from "@/lib/ideas/card";
import { diffLines, hunks } from "@/lib/ideas/diff";
import { computeUnitEconomics } from "@/lib/ideas/economics";
import { getIdea, listVersions } from "@/lib/ideas/service";
import { PARTNER_MODEL_ID } from "@/lib/models";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const [{ id }, { workspace }] = await Promise.all([
    params,
    requireWorkspace(),
  ]);
  const idea = await getIdea(workspace.id, id);
  return { title: idea?.title ?? "Idea" };
}

export default async function IdeaPage({ params }: Params) {
  composeIntelligo();
  const [{ id }, { workspace, membership }] = await Promise.all([
    params,
    requireWorkspace(),
  ]);
  const idea = await getIdea(workspace.id, id);
  if (!idea) notFound();
  const [versions, events, t] = await Promise.all([
    listVersions(workspace.id, id),
    queryAuditEvents({
      workspaceId: workspace.id,
      resourceKind: "idea",
      resourceId: id,
      limit: 50,
    }),
    getTranslations("ideas"),
  ]);

  const views: VersionView[] = versions.map((version, index) => {
    const previous = versions[index + 1];
    const text = cardToMarkdown(version.card);
    return {
      version: version.version,
      source: version.source,
      score: version.card.score,
      verdict: version.card.verdict,
      costMicros: version.providerCostMicros,
      createdAt: version.createdAt.toISOString(),
      changes: previous
        ? hunks(diffLines(cardToMarkdown(previous.card), text))
        : [],
    };
  });
  const roles = String(membership.role).split(",");

  return (
    <IdeaDetail
      idea={{
        id: idea.id,
        title: idea.title,
        oneLiner: idea.oneLiner,
        stage: idea.stage,
        verdict: idea.verdict,
        score: idea.score,
        version: idea.version,
        visibility: idea.visibility,
        shareToken: idea.shareToken,
        conversationId: idea.conversationId,
        providerCostMicros: idea.providerCostMicros,
        updatedAt: idea.updatedAt.toISOString(),
      }}
      markdown={cardToMarkdown(idea.card)}
      card={idea.card}
      economics={computeUnitEconomics({
        modelId: PARTNER_MODEL_ID,
        ...idea.card.usage,
        pricePerSeatMicros: idea.card.pricing.tiers[0]?.priceMicros ?? 0,
      })}
      buildMap={mapToIntelligo(BASELINE_CAPABILITIES, idea.title)}
      versions={views}
      activity={events.map((event) => ({
        id: event.id,
        action: event.action,
        label: t.has(`activity.${event.action}`)
          ? t(`activity.${event.action}`)
          : event.action,
        at: event.createdAt.toISOString(),
      }))}
      canManage={roles.includes("owner") || roles.includes("admin")}
      appUrl={process.env.NEXT_PUBLIC_APP_URL ?? ""}
    />
  );
}
