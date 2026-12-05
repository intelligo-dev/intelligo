"use client";

import * as React from "react";
import {
  ArrowLeftIcon,
  DownloadIcon,
  GlobeIcon,
  LinkIcon,
  LockIcon,
  MessageSquareIcon,
  Trash2Icon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";

import { changeStage, changeVisibility, deleteIdea } from "@/actions/ideas";
import { StageSelect } from "@/components/ideas/ideas-board";
import { BuildMapBody, EconomicsTiles } from "@/components/ideas/tool-cards";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { CopyButton } from "@/components/ui/copy-button";
import { TextView } from "@/components/ui/document-viewer";
import { FileDiff } from "@/components/ui/ai-file-diff";
import { HoldActionButton } from "@/components/ui/hold-action-button";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import {
  MorphSelect,
  MorphSelectContent,
  MorphSelectItem,
  MorphSelectTrigger,
  MorphSelectValue,
} from "@/components/ui/select-morph";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Link, useRouter } from "@/i18n/navigation";
import type { BuildMap } from "@/lib/ideas/build-map";
import type { IdeaCard } from "@/lib/ideas/card";
import type { DiffLine } from "@/lib/ideas/diff";
import type { Economics } from "@/lib/ideas/economics";
import { formatUsd, STAGE_STATUS, VERDICT_STATUS } from "@/lib/ideas/format";
import {
  IDEA_VISIBILITIES,
  type IdeaStage,
  type IdeaVisibility,
} from "@/lib/ideas/service-types";

export type VersionView = {
  version: number;
  source: string;
  score: number;
  verdict: IdeaCard["verdict"];
  costMicros: number;
  createdAt: string;
  changes: DiffLine[];
};

type IdeaView = {
  id: string;
  title: string;
  oneLiner: string;
  stage: IdeaStage;
  verdict: IdeaCard["verdict"];
  score: number;
  version: number;
  visibility: IdeaVisibility;
  shareToken: string | null;
  conversationId: string | null;
  providerCostMicros: number;
  updatedAt: string;
};

const VISIBILITY_ICON = {
  workspace: LockIcon,
  link: LinkIcon,
  public: GlobeIcon,
};

export function IdeaDetail({
  idea,
  markdown,
  card,
  economics,
  buildMap,
  versions,
  activity,
  canManage,
  appUrl,
}: {
  idea: IdeaView;
  markdown: string;
  card: IdeaCard;
  economics: Economics;
  buildMap: BuildMap;
  versions: VersionView[];
  activity: { id: string; action: string; label: string; at: string }[];
  canManage: boolean;
  appUrl: string;
}) {
  const t = useTranslations("ideas");
  const format = useFormatter();
  const router = useRouter();

  const run = async (
    action: () => Promise<{ success: boolean; error?: string }>,
    done: string,
    after?: () => void
  ) => {
    const result = await action();
    if (result.success) {
      toast.success(done);
      if (after) after();
      else router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  const shareUrl = idea.shareToken ? `${appUrl}/i/${idea.shareToken}` : null;

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Button variant="ghost" size="sm" render={<Link href="/ideas" />}>
        <ArrowLeftIcon />
        {t("detail.back")}
      </Button>

      <PageHeader>
        <PageHeaderContent>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={VERDICT_STATUS[idea.verdict]} dot>
              {t(`verdict.${idea.verdict}`)}
            </StatusBadge>
            <StatusBadge status={STAGE_STATUS[idea.stage]}>
              {t(`stage.${idea.stage}`)}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              {t("tool.version", { version: idea.version })} ·{" "}
              {format.relativeTime(new Date(idea.updatedAt))}
            </span>
          </div>
          <PageHeaderTitle>{idea.title}</PageHeaderTitle>
          <PageHeaderDescription>{idea.oneLiner}</PageHeaderDescription>
        </PageHeaderContent>
        <PageHeaderActions>
          {idea.conversationId && (
            <Button
              variant="outline"
              render={<Link href={`/chat/${idea.conversationId}`} />}
            >
              <MessageSquareIcon />
              {t("detail.continue")}
            </Button>
          )}
          <Button
            variant="outline"
            render={<a href={`/api/ideas/${idea.id}/export`} download />}
          >
            <DownloadIcon />
            {t("detail.export")}
          </Button>
        </PageHeaderActions>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Tabs defaultValue="card">
          <TabsList>
            <TabsTrigger value="card">{t("detail.tabs.card")}</TabsTrigger>
            <TabsTrigger value="economics">
              {t("detail.tabs.economics")}
            </TabsTrigger>
            <TabsTrigger value="build">{t("detail.tabs.build")}</TabsTrigger>
            <TabsTrigger value="versions">
              {t("detail.tabs.versions", { count: versions.length })}
            </TabsTrigger>
            <TabsTrigger value="activity">
              {t("detail.tabs.activity")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="card" className="space-y-4 pt-4">
            <TextView content={markdown} title={idea.title} />
            {card.assumptions.length > 0 && (
              <Collapsible className="rounded-lg border p-3">
                <CollapsibleTrigger className="text-sm font-medium">
                  {t("detail.assumptions", { count: card.assumptions.length })}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-muted-foreground">
                    {card.assumptions.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            )}
          </TabsContent>

          <TabsContent value="economics" className="space-y-3 pt-4">
            <p className="text-sm text-muted-foreground">
              {t("detail.economicsIntro", {
                actions: card.usage.actionsPerUserMonth,
                input: card.usage.inputTokensPerAction,
                output: card.usage.outputTokensPerAction,
                price: formatUsd(card.pricing.tiers[0]?.priceMicros ?? 0),
              })}
            </p>
            {economics.ok ? (
              <EconomicsTiles economics={economics} />
            ) : (
              <p className="text-sm">
                {t("economics.unknownModel", { model: economics.modelId })}
              </p>
            )}
          </TabsContent>

          <TabsContent value="build" className="pt-4">
            <BuildMapBody map={buildMap} />
          </TabsContent>

          <TabsContent value="versions" className="space-y-3 pt-4">
            {versions.map((version) => (
              <div
                key={version.version}
                className="space-y-2 rounded-lg border p-3"
              >
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">
                    {t("tool.version", { version: version.version })}
                  </span>
                  <StatusBadge status={VERDICT_STATUS[version.verdict]}>
                    {t(`verdict.${version.verdict}`)}
                  </StatusBadge>
                  <span className="tabular-nums">{version.score}</span>
                  <span className="text-muted-foreground">
                    {t(`detail.source.${version.source}`)} ·{" "}
                    {format.relativeTime(new Date(version.createdAt))} ·{" "}
                    {formatUsd(version.costMicros)}
                  </span>
                </div>
                {version.changes.length > 0 && (
                  <FileDiff
                    file={t("detail.changes", {
                      from: version.version - 1,
                      to: version.version,
                    })}
                    lines={version.changes}
                    status="complete"
                    language="markdown"
                    defaultOpen={version.version === idea.version}
                    collapseOnComplete={false}
                    statusLabels={{ complete: t("detail.changed") }}
                    changesLabel={t("detail.changesLabel")}
                    copyLabel={t("copy")}
                    copiedLabel={t("copied")}
                  />
                )}
              </div>
            ))}
          </TabsContent>

          <TabsContent value="activity" className="pt-4">
            <ol className="space-y-2 text-sm">
              {activity.map((event) => (
                <li
                  key={event.id}
                  className="flex justify-between gap-4 border-b pb-2"
                >
                  <span>{event.label}</span>
                  <time className="text-muted-foreground" dateTime={event.at}>
                    {format.dateTime(new Date(event.at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </li>
              ))}
            </ol>
          </TabsContent>
        </Tabs>

        <aside className="space-y-6">
          <section className="space-y-2">
            <h2 className="text-sm font-medium">{t("score")}</h2>
            <div className="flex items-center gap-2">
              <Progress
                value={idea.score}
                className="h-2"
                aria-label={t("score")}
              />
              <span className="text-lg font-semibold tabular-nums">
                {idea.score}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("detail.cardCost", {
                cost: formatUsd(idea.providerCostMicros),
              })}
            </p>
          </section>

          <section className="space-y-2">
            <StageSelect
              value={idea.stage}
              onChange={(stage) =>
                run(() => changeStage(idea.id, stage), t("board.movedOne"))
              }
            />
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-medium">{t("detail.sharing")}</h2>
            <MorphSelect
              value={idea.visibility}
              disabled={!canManage}
              onValueChange={(value) =>
                value &&
                run(
                  () => changeVisibility(idea.id, value as IdeaVisibility),
                  t(`detail.visibilityChanged.${value as IdeaVisibility}`)
                )
              }
            >
              <MorphSelectTrigger
                className="w-full"
                aria-label={t("detail.sharing")}
              >
                <MorphSelectValue>
                  {(value: IdeaVisibility) => t(`visibility.${value}`)}
                </MorphSelectValue>
              </MorphSelectTrigger>
              <MorphSelectContent>
                {IDEA_VISIBILITIES.map((visibility) => {
                  const Icon = VISIBILITY_ICON[visibility];
                  return (
                    <MorphSelectItem key={visibility} value={visibility}>
                      <Icon className="size-4" aria-hidden />
                      {t(`visibility.${visibility}`)}
                    </MorphSelectItem>
                  );
                })}
              </MorphSelectContent>
            </MorphSelect>
            {!canManage && (
              <p className="text-xs text-muted-foreground">
                {t("errors.forbidden")}
              </p>
            )}
            {shareUrl && (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1">
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {shareUrl}
                </span>
                <CopyButton
                  value={shareUrl}
                  label={t("detail.copyLink")}
                  copiedLabel={t("copied")}
                />
              </div>
            )}
            {idea.visibility === "public" && (
              <p className="text-xs text-muted-foreground">
                {t("detail.galleryNote")}
              </p>
            )}
          </section>

          {canManage && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-destructive">
                {t("detail.danger")}
              </h2>
              <HoldActionButton
                variant="destructive"
                className="w-full"
                onConfirm={() =>
                  run(
                    () => deleteIdea(idea.id),
                    t("board.deleted"),
                    () => router.push("/ideas")
                  )
                }
                labels={{
                  holding: t("detail.holding"),
                  complete: t("board.deleted"),
                  description: t("detail.holdDescription"),
                  confirmed: t("board.deleted"),
                }}
              >
                <Trash2Icon />
                {t("detail.holdToDelete")}
              </HoldActionButton>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
