"use client";

import * as React from "react";
import {
  ArrowUpRightIcon,
  LayersIcon,
  RocketIcon,
  ShuffleIcon,
  SkullIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { AnimatedList, AnimatedListItem } from "@/components/ui/animated-list";
import { Button } from "@/components/ui/button";
import { ExpandableTabs } from "@/components/ui/expandable-tabs";
import {
  MorphingModal,
  MorphingModalContent,
  MorphingModalDescription,
  MorphingModalHeader,
  MorphingModalTitle,
  MorphingModalTrigger,
} from "@/components/ui/morphing-modal";
import { Progress } from "@/components/ui/progress";
import { PropertyList } from "@/components/ui/property-list";
import { StatusBadge } from "@/components/ui/status-badge";
import { Link } from "@/i18n/navigation";
import { formatUsd, VERDICT_STATUS } from "@/lib/ideas/format";
import type { PublicCard } from "@/lib/ideas/public";

const FILTERS = ["all", "go", "pivot", "kill"] as const;
type Filter = (typeof FILTERS)[number];

const ICONS: Record<Filter, React.ReactNode> = {
  all: <LayersIcon />,
  go: <RocketIcon />,
  pivot: <ShuffleIcon />,
  kill: <SkullIcon />,
};

/** Featured cards, filterable by verdict; each opens in place. */
export function Gallery({ cards }: { cards: PublicCard[] }) {
  const t = useTranslations("site");
  const ti = useTranslations("ideas");
  const [filter, setFilter] = React.useState<Filter>("all");
  const shown =
    filter === "all" ? cards : cards.filter((c) => c.verdict === filter);

  if (cards.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        {t("gallery.empty")}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ExpandableTabs
        items={FILTERS.map((id) => ({
          id,
          label: id === "all" ? t("gallery.all") : ti(`verdict.${id}`),
          icon: ICONS[id],
        }))}
        value={filter}
        onValueChange={(id) => setFilter((id as Filter | null) ?? "all")}
        collapsible={false}
      />
      <AnimatedList
        key={filter}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {shown.map((card) => (
          <AnimatedListItem key={card.token}>
            <GalleryCard card={card} />
          </AnimatedListItem>
        ))}
      </AnimatedList>
    </div>
  );
}

function GalleryCard({ card }: { card: PublicCard }) {
  const t = useTranslations("site");
  const ti = useTranslations("ideas");
  return (
    <MorphingModal>
      <MorphingModalTrigger className="h-full w-full">
        <div className="flex w-full items-center justify-between gap-2">
          <StatusBadge status={VERDICT_STATUS[card.verdict]} dot>
            {ti(`verdict.${card.verdict}`)}
          </StatusBadge>
          <span className="text-xs tabular-nums text-muted-foreground">
            {card.score}/100
          </span>
        </div>
        <span className="mt-1 font-medium">{card.title}</span>
        <span className="line-clamp-2 text-muted-foreground">
          {card.oneLiner}
        </span>
      </MorphingModalTrigger>
      <MorphingModalContent
        labels={{ close: t("gallery.close") }}
        className="max-w-lg"
      >
        <MorphingModalHeader>
          <MorphingModalTitle>{card.title}</MorphingModalTitle>
          <MorphingModalDescription>{card.oneLiner}</MorphingModalDescription>
        </MorphingModalHeader>
        <div className="space-y-4 px-6 pb-6">
          <div className="flex items-center gap-2">
            <Progress
              value={card.score}
              className="h-1.5"
              aria-label={ti("score")}
            />
            <span className="text-sm tabular-nums">{card.score}</span>
          </div>
          <PropertyList
            properties={[
              {
                key: "segment",
                label: ti("card.segment"),
                value: card.segment,
              },
              { key: "wedge", label: ti("card.wedge"), value: card.wedge },
              {
                key: "competitors",
                label: ti("card.competitors"),
                value: card.competitors,
              },
              { key: "risks", label: ti("card.risks"), value: card.risks },
              {
                key: "cost",
                label: t("gallery.cost"),
                value: formatUsd(card.costMicros),
              },
            ]}
            collapseEmpty
          />
          <div className="flex flex-wrap gap-2">
            <Button render={<Link href={`/i/${card.token}`} />}>
              {t("gallery.openCard")}
              <ArrowUpRightIcon />
            </Button>
            <Button variant="outline" render={<Link href="/signup" />}>
              {t("cta.validateYours")}
            </Button>
          </div>
        </div>
      </MorphingModalContent>
    </MorphingModal>
  );
}
