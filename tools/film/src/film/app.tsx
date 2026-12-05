import type { CSSProperties, ReactNode } from "react";
import type { UIMessage } from "ai";
import { IFrame } from "remotion";
import { useFormatter, useTranslations } from "use-intl";
import {
  ChartColumnIcon,
  FileCodeIcon,
  FileTextIcon,
  GaugeIcon,
  SheetIcon,
  UsersIcon,
  WalletIcon,
  ActivityIcon,
} from "lucide-react";
import { cn } from "../lib";
import { USER, WORKSPACE, WORKSPACES } from "../FilmProviders";
import { AppSidebar } from "@ui/components/shell/app-sidebar";
import { Separator } from "@ui/components/ui/separator";
import {
  AISidebarInset,
  AISidebarProvider,
  AISidebarTrigger,
} from "@ui/components/ui/ai-sidebar";
import { PathnameContext } from "@ui/i18n/navigation";
import { DashboardHero } from "@ui/components/dashboard/dashboard-hero";
import { PromptBar } from "@ui/components/dashboard/prompt-bar";
import { Message } from "@ui/components/chat/message";
import { ChatInput } from "@ui/components/chat/chat-input";
import { CreditStatusBanner } from "@ui/components/chat/credit-status-banner";
import { ChatEmpty } from "@ui/components/chat/chat-empty";
import type { ToolRendererActions } from "@ui/lib/chat-renderers";
import { TextView, CodeView } from "@ui/components/ui/document-viewer";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ui/components/ui/card";
import { Button } from "@ui/components/ui/button";
import { Badge } from "@ui/components/ui/badge";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@ui/components/ui/page-header";
import {
  StatCard,
  StatCardHeader,
  StatCardLabel,
  StatCardValue,
} from "@ui/components/ui/stat-card";
import { StatusBadge } from "@ui/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ui/components/ui/table";
import {
  ECONOMICS_ROWS,
  EXECUTIONS,
  MARGIN_PERCENT,
  MODEL,
  TOTALS,
  providerCostMicros,
  usd,
} from "./trial";

/** A card's controls render only with actions bound; a video never fires them. */
const TOOL_ACTIONS: ToolRendererActions = {
  sendMessage: () => {},
  addToolResult: () => {},
  addToolApprovalResponse: () => {},
  openCanvas: () => {},
  closeCanvas: () => {},
};

/** The starters the product's `chat-config` offers on an empty chat. */
export const STARTERS = [
  "Pressure-test my idea",
  "Size the market",
  "Draft a landing page",
];

export const APP_W = 1440;
export const APP_H = 860;
const SIDEBAR = 256;

/**
 * The shell's top bar. The registry's `ShellHeader` is a server
 * component (it reads its copy with next-intl/server), so the film
 * renders the same markup from the same primitives.
 */
function ShellHeader({ children }: { children?: ReactNode }) {
  const t = useTranslations("app-shell");
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <AISidebarTrigger
        size="icon-sm"
        label={t("sidebar.toggle")}
        className="-ml-1"
      />
      <div className="mr-2 flex h-4 items-center">
        <Separator orientation="vertical" />
      </div>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </header>
  );
}

/** The real shell: AppSidebar and the top bar around a page. */
export function AppShell({
  pathname,
  agent,
  agentRing = 0,
  children,
  style,
}: {
  pathname: string;
  agent?: { name: string; icon?: string };
  agentRing?: number;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="film-stage absolute inset-0" style={style}>
      <AISidebarProvider
        className="h-full min-h-0 overflow-hidden"
        style={{ "--sidebar-width": `${SIDEBAR}px` } as CSSProperties}
      >
        <PathnameContext.Provider value={pathname}>
          <AppSidebar
            workspace={WORKSPACE}
            workspaces={WORKSPACES}
            user={USER}
          />
          <AISidebarInset className="min-h-0 overflow-hidden">
            <ShellHeader>
              {agent && (
                // The chat page portals its bar into the header's slot; the
                // agent's identity leads it.
                <span
                  className="mr-1 flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-sm text-muted-foreground"
                  style={{
                    boxShadow: `0 0 0 2px color-mix(in oklab, var(--foreground) ${Math.round(agentRing * 60)}%, transparent)`,
                  }}
                >
                  {agent.icon && <span aria-hidden>{agent.icon}</span>}
                  <span>{agent.name}</span>
                </span>
              )}
            </ShellHeader>
            <div className="relative min-h-0 flex-1 overflow-hidden">
              {children}
            </div>
          </AISidebarInset>
        </PathnameContext.Provider>
      </AISidebarProvider>
    </div>
  );
}

/** The dashboard page: the real hero and prompt bar. */
export function DashboardPage() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-full max-w-3xl space-y-8 px-6">
        <DashboardHero resume={null} />
        <PromptBar />
      </div>
    </div>
  );
}

/**
 * The chat page: the real Message components, newest at the bottom (the
 * thread pinned to its end, as the app's scroller keeps it), the real
 * composer under them, and the canvas beside them when a document is open.
 */
export function ChatPage({
  messages,
  streaming,
  draft = "",
  canvas,
  canvasWidth = 0,
  disabled = false,
  banner,
}: {
  messages: UIMessage[];
  streaming: boolean;
  draft?: string;
  canvas?: ReactNode;
  canvasWidth?: number;
  disabled?: boolean;
  banner?: ReactNode;
}) {
  const t = useTranslations("chat");
  const composer = (
    <ChatInput
      conversationId="conv_film"
      value={draft}
      onChange={() => {}}
      onSend={() => {}}
      onStop={() => {}}
      isStreaming={streaming}
      disabled={disabled}
      disabledPlaceholder={t("input.blockedPlaceholder")}
    />
  );
  if (messages.length === 0 && !banner)
    return (
      <div className="flex h-full flex-col">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
          <ChatEmpty
            starters={STARTERS}
            onStarterSelect={() => {}}
            composer={composer}
          />
        </div>
      </div>
    );
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
            {messages.map((message, index) => (
              <Message
                key={message.id}
                conversationId="conv_film"
                message={message}
                isLastMessage={index === messages.length - 1}
                isStreaming={streaming}
                toolActions={TOOL_ACTIONS}
              />
            ))}
          </div>
        </div>
        <div className="mx-auto w-full max-w-3xl px-6 pb-4">
          {banner}
          {composer}
        </div>
      </div>
      {canvasWidth > 0 && (
        <div
          className="h-full shrink-0 overflow-hidden border-l border-border bg-background"
          style={{ width: canvasWidth }}
        >
          <div className="h-full" style={{ width: 600 }}>
            {canvas}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The credit banner in its blocked state, as the trial's 402 set it: the
 * route's QUOTA_EXCEEDED with the engine's `allowance_depleted` reason.
 */
export function OutOfCredits() {
  const t = useTranslations("chat");
  return (
    <div className="mb-3">
      <CreditStatusBanner
        quotaState={null}
        block={{
          code: "allowance_depleted",
          message: t("route.quotaExceeded"),
        }}
      />
    </div>
  );
}

export type CanvasDoc =
  | { kind: "text"; title: string; content: string; writing: boolean }
  | { kind: "sheet"; title: string; rows: number; writing: boolean }
  | {
      kind: "code";
      title: string;
      content: string;
      writing: boolean;
      preview: boolean;
      html: string;
    };

/** The canvas: its header, then the document as its kind draws it. */
export function Canvas({ doc }: { doc: CanvasDoc }) {
  const t = useTranslations("chat");
  const Icon =
    doc.kind === "text"
      ? FileTextIcon
      : doc.kind === "sheet"
        ? SheetIcon
        : FileCodeIcon;
  const kindLabel =
    doc.kind === "text"
      ? "Document"
      : doc.kind === "sheet"
        ? "Spreadsheet"
        : "Code · html";
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-5 py-3">
        <span className="flex size-9 items-center justify-center rounded-lg border border-border">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{doc.title}</div>
          <div className="text-xs text-muted-foreground">
            {doc.writing ? t("artifactCard.streaming") : kindLabel}
          </div>
        </div>
        {doc.kind === "code" && (
          <div className="flex rounded-lg bg-muted p-0.5 text-xs">
            <span
              className={cn(
                "rounded-md px-2.5 py-1",
                doc.preview && "bg-background font-medium shadow-sm",
              )}
            >
              Preview
            </span>
            <span
              className={cn(
                "rounded-md px-2.5 py-1",
                !doc.preview && "bg-background font-medium shadow-sm",
              )}
            >
              Code
            </span>
          </div>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {doc.kind === "text" && (
          <div className="px-6 py-5">
            <TextView
              content={doc.content}
              title={doc.title}
              streaming={doc.writing}
            />
          </div>
        )}
        {doc.kind === "sheet" && <SheetGrid rows={doc.rows} />}
        {doc.kind === "code" &&
          (doc.preview ? (
            <div className="absolute inset-0 p-3">
              <IFrame
                title={doc.title}
                srcDoc={`<meta name="color-scheme" content="light">${doc.html}`}
                className="size-full rounded-lg border border-border"
              />
            </div>
          ) : (
            <div className="flex h-full flex-col justify-end overflow-hidden text-[12px]">
              <CodeView content={doc.content} title={doc.title} />
            </div>
          ))}
      </div>
    </div>
  );
}

/** The sheet editor's grid, filled to `rows` of the trial's CSV. */
function SheetGrid({ rows }: { rows: number }) {
  const shown = ECONOMICS_ROWS.slice(0, rows);
  const cols = ["", "A", "B", "C"];
  return (
    <div className="p-4 text-[13px]">
      <div
        className="grid overflow-hidden rounded-md border border-border"
        style={{ gridTemplateColumns: "40px 210px 80px 1fr" }}
      >
        {cols.map((c, i) => (
          <div
            key={i}
            className="border-b border-r border-border bg-muted/60 px-2 py-1.5 font-medium last:border-r-0"
          >
            {c}
          </div>
        ))}
        {Array.from({ length: Math.max(ECONOMICS_ROWS.length, 14) }).map(
          (_, r) => {
            const row = shown[r];
            return [
              <div
                key={`n${r}`}
                className="border-b border-r border-border bg-muted/30 px-2 py-1.5 text-center text-muted-foreground"
              >
                {r + 1}
              </div>,
              ...[0, 1, 2].map((c) => (
                <div
                  key={`${r}-${c}`}
                  className={cn(
                    "truncate border-b border-r border-border px-2 py-1.5 last:border-r-0",
                    r === 0 && row && "font-medium",
                    c === 1 && "text-right tabular-nums",
                    c === 2 && "text-muted-foreground",
                  )}
                >
                  {row?.[c] ?? ""}
                </div>
              )),
            ];
          },
        )}
      </div>
    </div>
  );
}

const STATUS_VARIANT = {
  succeeded: "success",
  settling: "warning",
  refused: "neutral",
} as const;

/**
 * The usage page, composed from its own primitives and copy (the page
 * itself is a server component). Rows are the trial's executions; the
 * newest is held at its reservation until `settled`.
 */
export function UsagePage({
  settled,
  glow,
}: {
  settled: number;
  glow: number;
}) {
  const t = useTranslations("usage");
  const format = useFormatter();
  const rows = EXECUTIONS.filter((e) => e.status === "succeeded")
    .slice()
    .reverse();
  const counted = settled >= 1;
  const stats = [
    {
      label: t("summaryCards.tokensUsed"),
      value: format.number(TOTALS.tokens),
    },
    {
      label: t("summaryCards.chargedAmount"),
      value: usd(TOTALS.chargedMicros, 2),
    },
    {
      label: t("summaryCards.requests"),
      value: format.number(TOTALS.requests),
    },
  ];
  return (
    <div className="space-y-6 px-8 py-8">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle>{t("page.title")}</PageHeaderTitle>
          <PageHeaderDescription>{t("page.description")}</PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>
      <div className="grid grid-cols-3 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.label}>
            <StatCardHeader>
              <StatCardLabel>{stat.label}</StatCardLabel>
              <StatCardValue>{counted ? stat.value : "—"}</StatCardValue>
            </StatCardHeader>
          </StatCard>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("recordsTable.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("recordsTable.columns.capability")}</TableHead>
                <TableHead>{t("recordsTable.columns.model")}</TableHead>
                <TableHead>{t("recordsTable.columns.status")}</TableHead>
                <TableHead className="text-right">
                  {t("recordsTable.columns.tokens")}
                </TableHead>
                <TableHead className="text-right">
                  {t("recordsTable.columns.chargedAmount")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, i) => {
                const pending = i === 0 && !counted;
                return (
                  <TableRow
                    key={row.startedAt}
                    style={
                      i === 0
                        ? {
                            background: `color-mix(in oklab, var(--muted) ${Math.round(glow * 100)}%, transparent)`,
                          }
                        : undefined
                    }
                  >
                    <TableCell>{row.capability}</TableCell>
                    <TableCell className="mono text-[13px]">
                      {row.model}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={
                          STATUS_VARIANT[pending ? "settling" : "succeeded"]
                        }
                        dot
                      >
                        {t(
                          `recordsTable.status.${pending ? "settling" : "succeeded"}`,
                        )}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {pending ? "—" : format.number(row.totalTokens ?? 0)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {pending
                        ? usd(row.reservedMicros ?? 0) + " held"
                        : usd(row.chargedMicros ?? 0)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

/** The pricing page's two plans, as the trial app's `lib/plans.ts` defines them. */
export function PricingPage({ highlight }: { highlight: number }) {
  const plans = [
    { name: "Free", blurb: "Get started", price: "Free", current: true },
    { name: "Pro", blurb: "For daily use", price: "$20", current: false },
  ];
  return (
    <div className="flex h-full flex-col items-center px-8 pt-16">
      <h1 className="heading text-5xl font-semibold tracking-tight">Pricing</h1>
      <p className="mt-3 text-lg text-muted-foreground">
        Start free, upgrade when you need more.
      </p>
      <div className="mt-12 grid w-full max-w-3xl grid-cols-2 gap-6">
        {plans.map((plan) => (
          <Card
            key={plan.name}
            className="gap-6 p-7"
            style={
              !plan.current
                ? {
                    boxShadow: `0 0 0 ${2 * highlight}px var(--foreground)`,
                    transform: `scale(${1 + 0.03 * highlight})`,
                  }
                : undefined
            }
          >
            <div className="flex items-center justify-between">
              <span className="text-2xl font-semibold">{plan.name}</span>
              {plan.current && <Badge variant="secondary">Current</Badge>}
            </div>
            <span className="-mt-3 text-muted-foreground">{plan.blurb}</span>
            <div className="flex items-baseline gap-2">
              <span className="heading text-5xl font-semibold">
                {plan.price}
              </span>
              {!plan.current && (
                <span className="text-muted-foreground">one-time</span>
              )}
            </div>
            <Button
              variant={plan.current ? "outline" : "default"}
              disabled={plan.current}
              className="w-full"
            >
              {plan.current ? "Current plan" : "Switch to Pro"}
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}

/** The admin console's sidebar and the revenue page, from the trial's numbers. */
export function AdminRevenue({ focus }: { focus: number }) {
  const cost = providerCostMicros(TOTALS.chargedMicros);
  const nav = [
    { icon: GaugeIcon, label: "Overview" },
    { icon: UsersIcon, label: "Users" },
    { icon: WalletIcon, label: "Revenue and costs", active: true },
    { icon: ActivityIcon, label: "Operations" },
  ];
  return (
    <div className="absolute inset-0 flex">
      <div className="flex h-full w-[256px] shrink-0 flex-col border-r border-border bg-sidebar px-3 py-4 text-sidebar-foreground">
        <div className="px-2 pb-4 text-sm font-semibold">Admin</div>
        {nav.map((item) => (
          <div
            key={item.label}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm",
              item.active && "bg-sidebar-accent font-medium",
            )}
          >
            <item.icon className="size-4" />
            {item.label}
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1 space-y-6 overflow-hidden bg-background px-8 py-8">
        <PageHeader>
          <PageHeaderContent>
            <PageHeaderTitle>Revenue and costs</PageHeaderTitle>
            <PageHeaderDescription>
              What the platform was paid, what the models cost, and every
              charge.
            </PageHeaderDescription>
          </PageHeaderContent>
        </PageHeader>
        <Card>
          <CardHeader>
            <CardTitle>Billing settings</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-4 text-sm">
            {[
              ["Currency", "USD"],
              ["One USD costs (in this currency)", "1"],
              [
                "Margin (% of cost — 400 is four times cost)",
                String(MARGIN_PERCENT),
              ],
            ].map(([label, value], i) => (
              <div key={label} className="space-y-1.5">
                <div className="text-muted-foreground">{label}</div>
                <div
                  className="rounded-md border border-input px-3 py-2"
                  style={
                    i === 2
                      ? { boxShadow: `0 0 0 ${2 * focus}px var(--foreground)` }
                      : undefined
                  }
                >
                  {value}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
        <div className="grid grid-cols-2 gap-4">
          {[
            ["Provider cost", usd(cost, 4)],
            ["Charged", usd(TOTALS.chargedMicros, 4)],
          ].map(([label, value]) => (
            <StatCard key={label}>
              <StatCardHeader>
                <StatCardLabel>{label}</StatCardLabel>
                <StatCardValue>{value}</StatCardValue>
              </StatCardHeader>
            </StatCard>
          ))}
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ChartColumnIcon className="size-4" /> By model
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Requests</TableHead>
                  <TableHead className="text-right">
                    Tokens (in / out)
                  </TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="mono text-[13px]">{MODEL}</TableCell>
                  <TableCell className="text-right">
                    {TOTALS.requests}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {TOTALS.inputTokens.toLocaleString("en-US")} /{" "}
                    {TOTALS.outputTokens.toLocaleString("en-US")}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {usd(cost)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
