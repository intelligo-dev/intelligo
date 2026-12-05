import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getAuthSession } from "@intelligo-dev/auth";

import { ReportDialog } from "@/components/public/report-dialog";
import { SiteFooter, SiteHeader } from "@/components/public/site-chrome";
import { Button } from "@/components/ui/button";
import { TextView } from "@/components/ui/document-viewer";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { Link } from "@/i18n/navigation";
import { cardToMarkdown } from "@/lib/ideas/card";
import { formatUsd, VERDICT_STATUS } from "@/lib/ideas/format";
import { getSharedIdea } from "@/lib/ideas/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { token } = await params;
  const idea = await getSharedIdea(token);
  if (!idea) return { title: "Idea", robots: { index: false } };
  return {
    title: idea.title,
    description: idea.oneLiner,
    // Only a card an operator featured is meant to be found.
    robots: { index: idea.visibility === "public" && idea.featured },
    openGraph: { title: idea.title, description: idea.oneLiner },
  };
}

export default async function SharedIdeaPage({ params }: Params) {
  const { token } = await params;
  const [idea, session, t, ti] = await Promise.all([
    getSharedIdea(token),
    getAuthSession().catch(() => null),
    getTranslations("site"),
    getTranslations("ideas"),
  ]);
  if (!idea) notFound();

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader signedIn={Boolean(session)} />
      <main className="container mx-auto max-w-3xl flex-1 space-y-6 px-4 py-10">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={VERDICT_STATUS[idea.verdict]} dot>
            {ti(`verdict.${idea.verdict}`)}
          </StatusBadge>
          <div className="flex w-40 items-center gap-2">
            <Progress
              value={idea.score}
              className="h-1.5"
              aria-label={ti("score")}
            />
            <span className="text-sm tabular-nums">{idea.score}</span>
          </div>
          <span className="text-xs text-muted-foreground">
            {t("shared.cost", { cost: formatUsd(idea.providerCostMicros) })}
          </span>
          <div className="ms-auto">
            <ReportDialog token={token} />
          </div>
        </div>
        <article className="rounded-xl border bg-card p-6">
          <TextView content={cardToMarkdown(idea.card)} title={idea.title} />
        </article>
        <div className="flex flex-col items-start gap-3 rounded-xl border bg-muted/30 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">{t("shared.ctaTitle")}</p>
            <p className="text-sm text-muted-foreground">
              {t("shared.ctaBody")}
            </p>
          </div>
          <Button render={<Link href={session ? "/chat" : "/signup"} />}>
            {t("cta.validateYours")}
          </Button>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
