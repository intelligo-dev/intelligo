"use client";

import * as React from "react";
import {
  ArrowUpRightIcon,
  LightbulbIcon,
  MessageSquarePlusIcon,
  SkullIcon,
  Trash2Icon,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";

import { changeStage, changeStageMany, deleteIdea } from "@/actions/ideas";
import { EconomicsTiles } from "@/components/ideas/tool-cards";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DataTable,
  DataTableFilterChips,
  DataTablePagination,
  DataTableToolbar,
  type DataTableColumn,
  type DataTableDensity,
} from "@/components/ui/data-table";
import { Progress } from "@/components/ui/progress";
import { PropertyList } from "@/components/ui/property-list";
import { RecordPanel } from "@/components/ui/record-panel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import type { IdeaCard } from "@/lib/ideas/card";
import type { Economics } from "@/lib/ideas/economics";
import { formatUsd, STAGE_STATUS, VERDICT_STATUS } from "@/lib/ideas/format";
import { boardSearch, type BoardParams } from "@/lib/ideas/query";
import { IDEA_STAGES, type IdeaStage } from "@/lib/ideas/service-types";

export type BoardRow = {
  id: string;
  title: string;
  oneLiner: string;
  stage: IdeaStage;
  verdict: IdeaCard["verdict"];
  score: number;
  version: number;
  providerCostMicros: number;
  updatedAt: string;
};

export type OpenIdea = {
  row: BoardRow;
  card: IdeaCard;
  economics: Economics | null;
};

const COLUMN_KEYS = ["title", "stage", "verdict", "score", "cost", "updated"];

export function IdeasBoard({
  rows,
  total,
  params,
  open,
  canManage,
}: {
  rows: BoardRow[];
  total: number;
  params: BoardParams;
  open: OpenIdea | null;
  canManage: boolean;
}) {
  const t = useTranslations("ideas");
  const format = useFormatter();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [visible, setVisible] = React.useState<string[]>(COLUMN_KEYS);
  const [density, setDensity] = React.useState<DataTableDensity>("comfortable");
  const [confirmDelete, setConfirmDelete] = React.useState<BoardRow | null>(
    null
  );

  const go = React.useCallback(
    (patch: Partial<BoardParams>) => {
      const next = { ...params, ...patch };
      startTransition(() => {
        router.replace(`${pathname}${boardSearch(next)}`, { scroll: false });
      });
    },
    [params, pathname, router]
  );

  // A page change keeps the open record only when it is still on screen.
  React.useEffect(() => {
    setSelected(new Set());
  }, [searchParams]);

  const run = async (
    action: () => Promise<{ success: boolean; error?: string }>,
    done: string
  ) => {
    const result = await action();
    if (result.success) {
      toast.success(done);
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  const stageFacet = {
    key: "stage",
    label: t("board.stage"),
    options: IDEA_STAGES.map((stage) => ({
      value: stage,
      label: t(`stage.${stage}`),
    })),
  };
  const verdictFacet = {
    key: "verdict",
    label: t("board.verdict"),
    options: (["go", "pivot", "kill"] as const).map((v) => ({
      value: v,
      label: t(`verdict.${v}`),
    })),
  };
  const filters = { stage: params.stages, verdict: params.verdicts };

  const allColumns: DataTableColumn<BoardRow>[] = [
    {
      key: "title",
      header: t("board.title"),
      sortKey: "title",
      cell: (row) => (
        <div className="min-w-56">
          <p className="font-medium">{row.title}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {row.oneLiner}
          </p>
        </div>
      ),
    },
    {
      key: "stage",
      header: t("board.stage"),
      cell: (row) => (
        <StatusBadge status={STAGE_STATUS[row.stage]}>
          {t(`stage.${row.stage}`)}
        </StatusBadge>
      ),
    },
    {
      key: "verdict",
      header: t("board.verdict"),
      cell: (row) => (
        <StatusBadge status={VERDICT_STATUS[row.verdict]} dot>
          {t(`verdict.${row.verdict}`)}
        </StatusBadge>
      ),
    },
    {
      key: "score",
      header: t("score"),
      sortKey: "score",
      cell: (row) => (
        <div className="flex w-28 items-center gap-2">
          <Progress
            value={row.score}
            className="h-1.5"
            aria-label={t("score")}
          />
          <span className="tabular-nums">{row.score}</span>
        </div>
      ),
    },
    {
      key: "cost",
      header: t("board.cost"),
      className: "text-right tabular-nums",
      cell: (row) => formatUsd(row.providerCostMicros),
    },
    {
      key: "updated",
      header: t("board.updated"),
      sortKey: "updated",
      className: "whitespace-nowrap text-muted-foreground",
      cell: (row) => format.relativeTime(new Date(row.updatedAt)),
    },
  ];
  const columns = allColumns.filter((c) => visible.includes(c.key));

  const index = open ? rows.findIndex((r) => r.id === open.row.id) : -1;
  const openRow = (row: BoardRow | undefined) => go({ open: row?.id ?? null });

  if (
    total === 0 &&
    !params.search &&
    !params.stages.length &&
    !params.verdicts.length
  ) {
    return <EmptyBoard />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <DataTableToolbar
        search={params.search}
        onSearch={(search) => go({ search, page: 1 })}
        facets={[stageFacet, verdictFacet]}
        filters={filters}
        onFilter={(key, values) =>
          go(
            key === "stage"
              ? { stages: values as IdeaStage[], page: 1 }
              : { verdicts: values as BoardParams["verdicts"], page: 1 }
          )
        }
        columns={allColumns.map(({ key, header }) => ({ key, header }))}
        visible={visible}
        onVisibleChange={setVisible}
        pinnedKey="title"
        density={density}
        onDensityChange={setDensity}
        labels={tableLabels(t)}
      >
        <Button size="sm" render={<Link href="/chat" />}>
          <MessageSquarePlusIcon />
          {t("board.new")}
        </Button>
      </DataTableToolbar>
      <DataTableFilterChips
        search={params.search}
        onSearch={(search) => go({ search, page: 1 })}
        facets={[stageFacet, verdictFacet]}
        filters={filters}
        onFilter={(key, values) =>
          go(
            key === "stage"
              ? { stages: values as IdeaStage[] }
              : { verdicts: values as BoardParams["verdicts"] }
          )
        }
        onReset={() => go({ search: "", stages: [], verdicts: [], page: 1 })}
        labels={tableLabels(t)}
      />
      {selected.size > 0 && (
        <BulkBar
          count={selected.size}
          onMove={(stage) =>
            run(
              () => changeStageMany([...selected], stage),
              t("board.moved", {
                count: selected.size,
                stage: t(`stage.${stage}`),
              })
            )
          }
          onClear={() => setSelected(new Set())}
        />
      )}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        sort={params.sort}
        order={params.order}
        onSort={(sort, order) =>
          go({ sort: sort as BoardParams["sort"], order })
        }
        onRowClick={openRow}
        activeRowKey={open?.row.id ?? null}
        selectedKeys={selected}
        onSelectedChange={setSelected}
        onHideColumn={(key) =>
          setVisible((keys) => keys.filter((k) => k !== key))
        }
        rowActions={(row) => [
          {
            key: "open",
            label: t("board.openFull"),
            icon: <ArrowUpRightIcon />,
            onSelect: () => router.push(`/ideas/${row.id}`),
          },
          {
            key: "validated",
            label: t("board.markValidated"),
            icon: <LightbulbIcon />,
            onSelect: () =>
              run(() => changeStage(row.id, "validated"), t("board.movedOne")),
          },
          {
            key: "kill",
            label: t("board.kill"),
            icon: <SkullIcon />,
            onSelect: () =>
              run(() => changeStage(row.id, "killed"), t("board.movedOne")),
          },
          ...(canManage
            ? [
                {
                  key: "delete",
                  label: t("board.delete"),
                  icon: <Trash2Icon />,
                  destructive: true,
                  onSelect: () => setConfirmDelete(row),
                },
              ]
            : []),
        ]}
        density={density}
        pending={pending}
        empty={
          <p className="p-8 text-center text-sm text-muted-foreground">
            {t("board.noMatches")}
          </p>
        }
        footer={
          <DataTablePagination
            page={params.page}
            pageSize={params.pageSize}
            total={total}
            onPageChange={(page) => go({ page, open: null })}
            onPageSizeChange={(pageSize) =>
              go({ pageSize, page: 1, open: null })
            }
            labels={tableLabels(t)}
          />
        }
        labels={tableLabels(t)}
      />

      <RecordPanel
        open={open !== null}
        onClose={() => openRow(undefined)}
        title={open?.card.title}
        description={open?.card.oneLiner}
        onPrevious={index > 0 ? () => openRow(rows[index - 1]) : undefined}
        onNext={
          index >= 0 && index < rows.length - 1
            ? () => openRow(rows[index + 1])
            : undefined
        }
        fullPageHref={open ? `/ideas/${open.row.id}` : undefined}
        LinkComponent={Link}
        labels={{
          previous: t("panel.previous"),
          next: t("panel.next"),
          fullPage: t("panel.fullPage"),
        }}
        footer={
          open && (
            <StageSelect
              value={open.row.stage}
              onChange={(stage) =>
                run(() => changeStage(open.row.id, stage), t("board.movedOne"))
              }
            />
          )
        }
      >
        {open && <IdeaSummary open={open} />}
      </RecordPanel>

      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("board.deleteTitle", { title: confirmDelete?.title ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("board.deleteBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("board.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const row = confirmDelete;
                setConfirmDelete(null);
                if (row) void run(() => deleteIdea(row.id), t("board.deleted"));
              }}
            >
              {t("board.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function IdeaSummary({ open }: { open: OpenIdea }) {
  const t = useTranslations("ideas");
  const { card } = open;
  return (
    <div className="space-y-6">
      <PropertyList
        properties={[
          {
            key: "verdict",
            label: t("board.verdict"),
            value: (
              <StatusBadge status={VERDICT_STATUS[card.verdict]} dot>
                {t(`verdict.${card.verdict}`)}
              </StatusBadge>
            ),
          },
          { key: "score", label: t("score"), value: card.score },
          { key: "segment", label: t("card.segment"), value: card.icp.segment },
          { key: "wedge", label: t("card.wedge"), value: card.wedge },
          {
            key: "competitors",
            label: t("card.competitors"),
            value: card.competitors.map((c) => c.name),
          },
          { key: "mvp", label: t("card.mvp"), value: card.mvpScope.in },
          { key: "risks", label: t("card.risks"), value: card.risks },
          {
            key: "cost",
            label: t("board.cost"),
            value: formatUsd(open.row.providerCostMicros),
            hint: t("tool.costHint"),
          },
        ]}
        collapseEmpty
      />
      {open.economics?.ok && (
        <section>
          <h3 className="mb-1 text-sm font-medium">{t("card.economics")}</h3>
          <EconomicsTiles economics={open.economics} />
        </section>
      )}
    </div>
  );
}

export function StageSelect({
  value,
  onChange,
}: {
  value: IdeaStage;
  onChange: (stage: IdeaStage) => void;
}) {
  const t = useTranslations("ideas");
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-muted-foreground">{t("board.stage")}</span>
      <Select
        value={value}
        onValueChange={(v) => v && onChange(v as IdeaStage)}
      >
        <SelectTrigger className="w-44" aria-label={t("board.stage")}>
          <SelectValue>{(v: IdeaStage) => t(`stage.${v}`)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {IDEA_STAGES.map((stage) => (
            <SelectItem key={stage} value={stage}>
              {t(`stage.${stage}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function BulkBar({
  count,
  onMove,
  onClear,
}: {
  count: number;
  onMove: (stage: IdeaStage) => void;
  onClear: () => void;
}) {
  const t = useTranslations("ideas");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <span className="font-medium">{t("board.selected", { count })}</span>
      <Select onValueChange={(v) => v && onMove(v as IdeaStage)}>
        <SelectTrigger
          size="sm"
          className="w-44"
          aria-label={t("board.moveTo")}
        >
          <SelectValue placeholder={t("board.moveTo")} />
        </SelectTrigger>
        <SelectContent>
          {IDEA_STAGES.map((stage) => (
            <SelectItem key={stage} value={stage}>
              {t(`stage.${stage}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button size="sm" variant="ghost" onClick={onClear}>
        {t("board.clearSelection")}
      </Button>
    </div>
  );
}

function EmptyBoard() {
  const t = useTranslations("ideas");
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-16 text-center">
      <LightbulbIcon className="size-8 text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("board.emptyTitle")}</h2>
        <p className="max-w-md text-sm text-muted-foreground">
          {t("board.emptyBody")}
        </p>
      </div>
      <Button render={<Link href="/chat" />}>
        <MessageSquarePlusIcon />
        {t("board.new")}
      </Button>
    </div>
  );
}

function tableLabels(t: ReturnType<typeof useTranslations<"ideas">>) {
  return {
    search: t("table.search"),
    noResults: t("board.noMatches"),
    rowsPerPage: t("table.rowsPerPage"),
    previousPage: t("table.previousPage"),
    nextPage: t("table.nextPage"),
    pageOf: (page: number, pages: number) => t("table.pageOf", { page, pages }),
    results: (count: number) => t("table.results", { count }),
    columns: t("table.columns"),
    density: t("table.density"),
    compact: t("table.compact"),
    comfortable: t("table.comfortable"),
    sortAscending: t("table.sortAscending"),
    sortDescending: t("table.sortDescending"),
    hideColumn: t("table.hideColumn"),
    selectAll: t("table.selectAll"),
    selectRow: t("table.selectRow"),
    actions: t("table.actions"),
    filters: t("table.filters"),
    clear: t("table.clear"),
    reset: t("table.reset"),
    noOptions: t("table.noOptions"),
  };
}
