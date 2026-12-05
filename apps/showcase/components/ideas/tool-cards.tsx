"use client";

import {
  ArrowUpRightIcon,
  BlocksIcon,
  CalculatorIcon,
  LightbulbIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/ai-code-block";
import { Progress } from "@/components/ui/progress";
import {
  StatCard,
  StatCardHeader,
  StatCardLabel,
  StatCardValue,
} from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { ToolResult } from "@/components/ui/ai-tool-result";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Link } from "@/i18n/navigation";
import type { ToolRendererProps } from "@/components/chat/renderers/types";
import type { BuildMap } from "@/lib/ideas/build-map";
import type { Economics } from "@/lib/ideas/economics";
import { formatBp, formatUsd, VERDICT_STATUS } from "@/lib/ideas/format";

const statusOf = (state: ToolRendererProps["state"]) =>
  state === "output-available"
    ? "success"
    : state === "output-error" || state === "output-denied"
      ? "error"
      : "running";

type CardOutput =
  | {
      ideaId: string;
      version: number;
      title: string;
      verdict: keyof typeof VERDICT_STATUS;
      score: number;
      costMicros: number;
    }
  | { error: "limit_reached"; used: number; limit: number };

/** The idea card a turn wrote: verdict, score, what it cost, and a way in. */
export function IdeaCardResult({
  state,
  output,
  isReadonly,
}: ToolRendererProps) {
  const t = useTranslations("ideas");
  const result = output as CardOutput | undefined;
  if (result && "error" in result) {
    return (
      <ToolResult
        tool="writeIdeaCard"
        title={t("tool.limitTitle")}
        status="error"
        icon={<LightbulbIcon />}
      >
        <div className="space-y-3 p-3 text-sm">
          <p>
            {t("tool.limitBody", { used: result.used, limit: result.limit })}
          </p>
          {!isReadonly && (
            <Button size="sm" render={<Link href="/pricing" />}>
              {t("tool.upgrade")}
            </Button>
          )}
        </div>
      </ToolResult>
    );
  }
  return (
    <ToolResult
      tool="writeIdeaCard"
      title={result ? result.title : t("tool.writing")}
      status={statusOf(state)}
      icon={<LightbulbIcon />}
      collapseOnComplete={false}
      meta={
        result ? (
          <Tooltip>
            <TooltipTrigger className="tabular-nums">
              {formatUsd(result.costMicros)}
            </TooltipTrigger>
            <TooltipContent>{t("tool.costHint")}</TooltipContent>
          </Tooltip>
        ) : undefined
      }
    >
      {result ? (
        <div className="flex flex-wrap items-center gap-3 p-3">
          <StatusBadge status={VERDICT_STATUS[result.verdict]} dot>
            {t(`verdict.${result.verdict}`)}
          </StatusBadge>
          <div className="flex min-w-40 flex-1 items-center gap-2">
            <Progress
              value={result.score}
              className="h-1.5"
              aria-label={t("score")}
            />
            <span className="text-sm tabular-nums">{result.score}</span>
          </div>
          <span className="text-xs text-muted-foreground">
            {t("tool.version", { version: result.version })}
          </span>
          {!isReadonly && (
            <Button
              size="sm"
              variant="outline"
              render={<Link href={`/ideas/${result.ideaId}`} />}
            >
              {t("tool.open")}
              <ArrowUpRightIcon />
            </Button>
          )}
        </div>
      ) : (
        <p className="p-3 text-sm text-muted-foreground">
          {t("tool.writingBody")}
        </p>
      )}
    </ToolResult>
  );
}

/** Unit economics as four tiles. */
export function EconomicsResult({ state, output }: ToolRendererProps) {
  const t = useTranslations("ideas");
  const result = output as Economics | undefined;
  return (
    <ToolResult
      tool="computeUnitEconomics"
      title={
        result?.ok
          ? t("economics.title", { model: result.modelName })
          : t("economics.pricing")
      }
      status={result && !result.ok ? "error" : statusOf(state)}
      icon={<CalculatorIcon />}
      collapseOnComplete={false}
      maxHeight={600}
    >
      {result && !result.ok ? (
        <p className="p-3 text-sm">
          {t("economics.unknownModel", { model: result.modelId })}
        </p>
      ) : result ? (
        <EconomicsTiles economics={result} />
      ) : null}
    </ToolResult>
  );
}

export function EconomicsTiles({
  economics,
}: {
  economics: Extract<Economics, { ok: true }>;
}) {
  const t = useTranslations("ideas");
  const margin = economics.grossMarginBp;
  const tiles = [
    {
      label: t("economics.perAction"),
      value: formatUsd(economics.costPerActionMicros),
    },
    {
      label: t("economics.perUserMonth"),
      value: formatUsd(economics.costPerUserMonthMicros),
    },
    {
      label: t("economics.credits", { margin: economics.marginBp / 10_000 }),
      value: formatUsd(economics.chargedPerUserMonthMicros),
    },
    {
      label: t("economics.grossMargin"),
      value: margin === null ? "—" : formatBp(margin),
      tone:
        margin === null
          ? undefined
          : margin < 5_000
            ? "text-destructive"
            : "text-success",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 p-3 @container sm:grid-cols-4">
      {tiles.map((tile) => (
        <StatCard key={tile.label} size="sm">
          <StatCardHeader>
            <StatCardLabel>{tile.label}</StatCardLabel>
            <StatCardValue className={tile.tone}>{tile.value}</StatCardValue>
          </StatCardHeader>
        </StatCard>
      ))}
      {economics.breakEvenActions !== null && (
        <p className="col-span-full text-xs text-muted-foreground">
          {t("economics.breakEven", { actions: economics.breakEvenActions })}
        </p>
      )}
    </div>
  );
}

/** The registry pages, seams and commands an idea builds on. */
export function BuildMapResult({ state, output }: ToolRendererProps) {
  const t = useTranslations("ideas");
  const map = output as BuildMap | undefined;
  return (
    <ToolResult
      tool="mapToIntelligo"
      title={
        map ? t("build.title", { count: map.items.length }) : t("build.mapping")
      }
      status={statusOf(state)}
      icon={<BlocksIcon />}
      collapseOnComplete={false}
      maxHeight={640}
    >
      {map && <BuildMapBody map={map} />}
    </ToolResult>
  );
}

export function BuildMapBody({ map }: { map: BuildMap }) {
  const t = useTranslations("ideas");
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap gap-1.5">
        {map.items.map((item) => (
          <Tooltip key={item.name}>
            <TooltipTrigger render={<span />}>
              <StatusBadge status="info">{item.name}</StatusBadge>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {item.description}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      {map.youWrite.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t("build.youWrite")}</p>
          <ul className="mt-1 list-disc ps-5 text-muted-foreground">
            {map.youWrite.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <CodeBlock
        code={map.commands.join("\n")}
        language="bash"
        filename={t("build.commands")}
        copyLabel={t("copy")}
        copiedLabel={t("copied")}
      />
    </div>
  );
}
