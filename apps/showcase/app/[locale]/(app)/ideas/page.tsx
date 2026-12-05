import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireWorkspace } from "@intelligo-dev/auth";

import {
  IdeasBoard,
  type BoardRow,
  type OpenIdea,
} from "@/components/ideas/ideas-board";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";
import { composeIntelligo } from "@/lib/intelligo";
import { computeUnitEconomics } from "@/lib/ideas/economics";
import { parseBoardParams } from "@/lib/ideas/query";
import { getIdea, listIdeas, type Idea } from "@/lib/ideas/service";
import { PARTNER_MODEL_ID } from "@/lib/models";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("ideas");
  return { title: t("board.heading") };
}

export const dynamic = "force-dynamic";

const toRow = (idea: Idea): BoardRow => ({
  id: idea.id,
  title: idea.title,
  oneLiner: idea.oneLiner,
  stage: idea.stage,
  verdict: idea.verdict,
  score: idea.score,
  version: idea.version,
  providerCostMicros: idea.providerCostMicros,
  updatedAt: idea.updatedAt.toISOString(),
});

export default async function IdeasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  composeIntelligo();
  const [t, { workspace, membership }, params] = await Promise.all([
    getTranslations("ideas"),
    requireWorkspace(),
    searchParams.then(parseBoardParams),
  ]);
  const [{ rows, total }, openIdea] = await Promise.all([
    listIdeas(workspace.id, params),
    params.open ? getIdea(workspace.id, params.open) : null,
  ]);

  // Priced here, where the model registry lives, not in the browser.
  const open: OpenIdea | null = openIdea
    ? {
        row: toRow(openIdea),
        card: openIdea.card,
        economics: computeUnitEconomics({
          modelId: PARTNER_MODEL_ID,
          ...openIdea.card.usage,
          pricePerSeatMicros: openIdea.card.pricing.tiers[0]?.priceMicros ?? 0,
        }),
      }
    : null;
  const roles = String(membership.role).split(",");

  return (
    <div className="container mx-auto flex h-[calc(100dvh-4rem)] flex-col gap-6 px-4 py-8">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle>{t("board.heading")}</PageHeaderTitle>
          <PageHeaderDescription>
            {t("board.description")}
          </PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>
      <IdeasBoard
        rows={rows.map(toRow)}
        total={total}
        params={params}
        open={open}
        canManage={roles.includes("owner") || roles.includes("admin")}
      />
    </div>
  );
}
