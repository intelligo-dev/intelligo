import "server-only";

/**
 * A workspace's members and payments as short tables on its support
 * page, and its executions as a paged list whose rows open in a panel.
 * Dates and amounts are written by the server, in the reader's locale
 * and time zone.
 */

import type {
  ExecutionDetail,
  PaymentRow,
  WorkspaceMember,
} from "@intelligo-dev/admin";
import { getTranslations } from "next-intl/server";

import { DataList, type ListRow } from "@/components/admin/data-list";
import { PaymentStatus, Status, toneOf } from "@/components/admin/panel";
import { Properties } from "@/components/admin/properties";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { adminFormat, type AdminFormat } from "@/lib/admin-format";
import type { ListQuery } from "@/lib/admin-list";

type Execution = ExecutionDetail["execution"];
type T = Awaited<ReturnType<typeof getTranslations>>;

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

export async function MemberTable({ rows }: { rows: WorkspaceMember[] }) {
  const t = await getTranslations("admin-console.workspace.members");
  const f = await adminFormat();
  if (rows.length === 0) return <Empty text={t("empty")} />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("email")}</TableHead>
          <TableHead>{t("name")}</TableHead>
          <TableHead>{t("role")}</TableHead>
          <TableHead className="text-right">{t("joined")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((m) => (
          <TableRow key={m.userId}>
            <TableCell>{m.email}</TableCell>
            <TableCell>{m.name ?? ""}</TableCell>
            <TableCell>
              <span className="inline-flex flex-wrap gap-1">
                <StatusBadge>{m.role}</StatusBadge>
                {m.platformRole && (
                  <StatusBadge status="info">{t("platformAdmin")}</StatusBadge>
                )}
              </span>
            </TableCell>
            <TableCell className="text-right text-xs tabular-nums">
              {f.date(m.joinedAt)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export async function PaymentTable({ rows }: { rows: PaymentRow[] }) {
  const t = await getTranslations("admin-console.workspace.payments");
  const f = await adminFormat();
  if (rows.length === 0) return <Empty text={t("empty")} />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("date")}</TableHead>
          <TableHead>{t("reference")}</TableHead>
          <TableHead>{t("status")}</TableHead>
          <TableHead className="text-right">{t("amount")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((p) => (
          <TableRow key={p.id}>
            <TableCell className="text-xs tabular-nums">
              {f.dateTime(p.createdAt)}
            </TableCell>
            <TableCell>{p.reference}</TableCell>
            <TableCell>
              <PaymentStatus status={p.status} fulfilledAt={p.fulfilledAt} />
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {f.money(p.amount)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** An amount on an execution row, or null when the row holds none. */
function amount(micros: number | null, currency: string | null) {
  return micros === null || !currency ? null : { amount: micros, currency };
}

function executionRow(e: Execution, t: T, tStatus: T, f: AdminFormat): ListRow {
  const charged = amount(e.chargedMicros, e.currency);
  return {
    id: e.id,
    cells: {
      started: f.dateTime(e.startedAt),
      capability: { text: e.capability, note: e.model ?? undefined },
      status: {
        text: "",
        badge: tStatus.has(e.status) ? tStatus(e.status) : e.status,
        tone: toneOf(e.status),
      },
      tokens: e.totalTokens === null ? "" : f.number(e.totalTokens),
      charged: {
        text: charged ? f.money(charged) : "",
        ...(e.billTo === "platform"
          ? { badge: t("platformPaid"), tone: "neutral" as const }
          : {}),
      },
    },
  };
}

function ExecutionPanel({
  detail,
  t,
  f,
}: {
  detail: ExecutionDetail;
  t: T;
  f: AdminFormat;
}) {
  const e = detail.execution;
  const money = (micros: number | null, currency: string | null) => {
    const value = amount(micros, currency);
    return value ? f.money(value) : null;
  };
  const conversation =
    detail.usage?.conversationId ??
    (typeof e.metadata?.conversationId === "string"
      ? e.metadata.conversationId
      : null);
  return (
    <Properties
      properties={[
        { key: "capability", label: t("capability"), value: e.capability },
        { key: "model", label: t("model"), value: e.model, mono: true },
        {
          key: "payer",
          label: t("payer"),
          value:
            e.billTo === "platform" ? t("payerPlatform") : t("payerWorkspace"),
        },
        {
          key: "tokens",
          label: t("tokensInOut"),
          value:
            e.totalTokens === null
              ? null
              : t("inOut", {
                  input: f.number(e.inputTokens ?? 0),
                  output: f.number(e.outputTokens ?? 0),
                }),
        },
        {
          key: "cacheRead",
          label: t("cacheRead"),
          value:
            e.cacheReadTokens === null ? null : f.number(e.cacheReadTokens),
        },
        {
          key: "held",
          label: t("held"),
          value: money(e.reservedMicros, e.currency),
        },
        {
          key: "charged",
          label: t("charged"),
          value: money(e.chargedMicros, e.currency),
        },
        {
          key: "cost",
          label: t("cost"),
          value: detail.usage ? f.money(detail.usage.providerCost) : null,
        },
        { key: "refusal", label: t("refusal"), value: e.refusalReason },
        { key: "error", label: t("error"), value: e.errorMessage },
        {
          key: "finished",
          label: t("finished"),
          value: f.dateTime(e.finishedAt),
        },
        {
          key: "duration",
          label: t("duration"),
          value:
            e.durationMs === null
              ? null
              : t("milliseconds", { value: f.number(e.durationMs) }),
        },
        {
          key: "conversation",
          label: t("conversation"),
          value: conversation,
          mono: true,
        },
        {
          key: "requestId",
          label: t("requestId"),
          value: e.requestId,
          mono: true,
        },
        { key: "id", label: t("id"), value: e.id, mono: true },
      ]}
    />
  );
}

/**
 * A workspace's runs, paged, with the one a row or a link names open in
 * the panel. The search box takes an execution id or a request id — what
 * a refusal, a log line or a trace quotes — and finds that run alone.
 */
export async function ExecutionList({
  rows,
  total,
  query,
  open,
}: {
  rows: Execution[];
  total: number;
  query: ListQuery;
  /** The run `query.open` names, when there is one in this workspace. */
  open: ExecutionDetail | null;
}) {
  const t = await getTranslations("admin-console.workspace.executions");
  const tStatus = await getTranslations("admin-console.status");
  const f = await adminFormat();

  return (
    <DataList
      columns={[
        { key: "started", header: t("started") },
        { key: "capability", header: t("capability") },
        { key: "status", header: t("status") },
        { key: "tokens", header: t("tokens"), className: "text-right" },
        { key: "charged", header: t("charged"), className: "text-right" },
      ]}
      rows={rows.map((e) => executionRow(e, t, tStatus, f))}
      total={total}
      page={query.page}
      pageSize={query.size}
      search={query.q}
      searchPlaceholder={t("search")}
      openId={open ? query.open : null}
      panelTitle={open?.execution.capability}
      panelDescription={
        open ? (
          <span className="inline-flex items-center gap-2">
            <Status status={open.execution.status} />
            {f.dateTime(open.execution.startedAt)}
          </span>
        ) : undefined
      }
      panel={open ? <ExecutionPanel detail={open} t={t} f={f} /> : undefined}
      empty={t("empty")}
    />
  );
}
