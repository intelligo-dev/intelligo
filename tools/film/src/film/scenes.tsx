import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { cn } from "../lib";
import { FilmProviders } from "../FilmProviders";
import {
  AdminRevenue,
  AppShell,
  APP_H,
  APP_W,
  Canvas,
  ChatPage,
  DashboardPage,
  OutOfCredits,
  PricingPage,
  UsagePage,
  type CanvasDoc,
} from "./app";
import {
  Camera,
  Chip,
  Cursor,
  Window,
  cameraAt,
  ease,
  streamed,
  typed,
} from "./kit";
import {
  ECONOMICS_PART,
  ECONOMICS_ROWS,
  EXECUTIONS,
  IDEA_CARD,
  IDEA_CARD_PART,
  LANDING_ASK,
  LANDING_HTML,
  LANDING_PART,
  LANDING_RUN,
  LANDING_TEXT,
  PITCH,
  PLAN,
  PUBLISH_ASK,
  PUBLISH_PART,
  PUBLISH_TEXT,
  SEARCH,
  VERDICT_TEXT,
  asMessage,
  usd,
} from "./trial";

/** The app window's place in the 1920×1080 world, its bar included. */
const WIN = { x: 240, y: 40, w: APP_W, h: APP_H + 40 };
/** The camera that frames the whole window above the caption band. */
const WIDE = { x: 960, y: 560, zoom: 0.86 };

function AppWindow({
  address,
  children,
  style,
}: {
  address: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <Window
      width={WIN.w}
      height={WIN.h}
      address={address}
      style={{ left: WIN.x, top: WIN.y, ...style }}
    >
      {children}
    </Window>
  );
}

const IDEA_PARTNER = { name: "Idea Partner", icon: "💡" };

/* ------------------------------------------------------------------ */
/* 01 · Hook: the trial's two turns, replayed part by part            */
/* ------------------------------------------------------------------ */

const H = {
  typeFrom: 18,
  typeTo: 76,
  sent: 84,
  plan: 96,
  search1: 108,
  s0: 124,
  search2: 132,
  s1: 148,
  card: 156,
  cardDone: 232,
  econ: 236,
  econDone: 280,
  s23: 286,
  text: [290, 334] as [number, number],
  askFrom: 340,
  askTo: 360,
  ask2: 366,
  lp: 374,
  lpDone: 408,
  preview: 412,
  chip: 438,
};
/** A frame after the hook's last turn has settled. */
const HOOK_END = 480;

const at = (state: string, part: Record<string, unknown>) => ({
  ...part,
  state,
});

function planPart(f: number) {
  const done = new Set<string>();
  if (f >= H.s0) done.add("s0");
  if (f >= H.s1) done.add("s1");
  if (f >= H.s23) {
    done.add("s2");
    done.add("s3");
  }
  return {
    type: "data-chat-task",
    id: "plan",
    data: {
      ...PLAN,
      status: "in_progress",
      items: PLAN.items.map((item) => ({
        ...item,
        status: done.has(item.id) ? "done" : "pending",
      })),
    },
  };
}

function markStep(id: string) {
  return {
    type: "tool-markStep",
    toolCallId: `film-mark-${id}`,
    state: "output-available",
    input: { id },
    output: { ok: true },
  };
}

function hookMessages(f: number) {
  if (f < H.sent) return [];
  const user1 = asMessage("u1", "user", [{ type: "text", text: PITCH }]);
  const parts: unknown[] = [];
  const makePlan = {
    type: "tool-makePlan",
    toolCallId: "film-plan",
    input: { title: PLAN.title, steps: PLAN.items.map((i) => i.title) },
    output: { ok: true },
  };
  if (f >= H.plan) {
    parts.push(
      at(f < H.plan + 8 ? "input-available" : "output-available", makePlan),
    );
    parts.push(planPart(f));
  }
  if (f >= H.search1)
    parts.push(
      at(
        f < H.search1 + 12 ? "input-available" : "output-available",
        SEARCH[0]!,
      ),
    );
  if (f >= H.s0) parts.push(markStep("s0"));
  if (f >= H.search2)
    parts.push(
      at(
        f < H.search2 + 12 ? "input-available" : "output-available",
        SEARCH[1]!,
      ),
    );
  if (f >= H.s1) parts.push(markStep("s1"));
  if (f >= H.card) {
    const writing = f < H.cardDone;
    parts.push({
      ...IDEA_CARD_PART,
      state: writing ? "input-streaming" : "output-available",
      input: {
        title: IDEA_CARD.title,
        markdown: writing ? cardText(f) : IDEA_CARD.markdown,
      },
      ...(writing ? { output: undefined } : {}),
    });
  }
  if (f >= H.econ) {
    const writing = f < H.econDone;
    parts.push({
      ...ECONOMICS_PART,
      state: writing ? "input-streaming" : "output-available",
      input: {
        title: "unit-economics.csv",
        csv: (ECONOMICS_PART.input as { csv: string }).csv,
      },
      output: writing
        ? undefined
        : { ...(ECONOMICS_PART.output as object), title: "unit-economics.csv" },
    });
  }
  if (f >= H.s23) parts.push(markStep("s2"), markStep("s3"));
  if (f >= H.text[0])
    parts.push({
      type: "text",
      text: streamed(f, H.text[0], H.text[1], VERDICT_TEXT),
    });
  const messages = [user1, asMessage("a1", "assistant", parts)];
  if (f >= H.ask2) {
    messages.push(
      asMessage("u2", "user", [{ type: "text", text: LANDING_ASK }]),
    );
    const lp: unknown[] = [];
    if (f >= H.lp) {
      const writing = f < H.lpDone;
      lp.push({
        ...LANDING_PART,
        state: writing ? "input-streaming" : "output-available",
        input: { title: "landing.html", html: writing ? "" : LANDING_HTML },
        output: writing
          ? undefined
          : { ...(LANDING_PART.output as object), title: "landing.html" },
      });
    }
    if (f >= H.lpDone + 6)
      lp.push({
        type: "text",
        text: streamed(f, H.lpDone + 6, H.lpDone + 70, LANDING_TEXT),
      });
    messages.push(asMessage("a2", "assistant", lp));
  }
  return messages;
}

const cardText = (f: number) =>
  streamed(f, H.card + 2, H.cardDone - 4, IDEA_CARD.markdown);

function hookCanvas(f: number): CanvasDoc | null {
  if (f < H.card) return null;
  if (f < H.econ)
    return {
      kind: "text",
      title: IDEA_CARD.title,
      content: f < H.cardDone ? cardText(f) : IDEA_CARD.markdown,
      writing: f < H.cardDone,
    };
  if (f < H.lp)
    return {
      kind: "sheet",
      title: "unit-economics.csv",
      rows: Math.round(
        ease(
          f,
          [H.econ + 4, H.econDone - 2],
          [0, ECONOMICS_ROWS.length],
          "linear",
        ),
      ),
      writing: f < H.econDone,
    };
  const code = LANDING_HTML.slice(
    0,
    Math.round(ease(f, [H.lp + 2, H.lpDone], [0, 2600], "linear")),
  );
  return {
    kind: "code",
    title: "landing.html",
    content: code,
    writing: f < H.lpDone,
    preview: f >= H.preview,
    html: LANDING_HTML,
  };
}

export function HookScene() {
  const f = useCurrentFrame();
  const draft =
    f < H.sent
      ? typed(f, H.typeFrom, H.typeTo, PITCH)
      : f >= H.askFrom && f < H.ask2
        ? typed(f, H.askFrom, H.askTo, LANDING_ASK)
        : "";
  const doc = hookCanvas(f);
  const canvasWidth = ease(f, [H.card, H.card + 20], [0, 600]);
  const streaming =
    f >= H.sent && (f < H.text[1] || (f >= H.ask2 && f < H.lpDone + 70));
  const cam = cameraAt(f, [
    [0, { x: 1060, y: 560, zoom: 1.12 }],
    [H.sent, { x: 1060, y: 560, zoom: 1.06 }],
    [H.sent + 30, WIDE],
    [H.card, WIDE],
    [H.card + 30, { x: 1010, y: 560, zoom: 0.9 }],
    [H.lpDone, { x: 1010, y: 560, zoom: 0.9 }],
    [H.preview + 30, { x: 1440, y: 480, zoom: 1.28 }],
  ]);
  const chip = ease(f, [H.chip, H.chip + 14]);
  return (
    <AbsoluteFill>
      <Camera {...cam}>
        <AppWindow address="localhost:3000/chat">
          <AppShell pathname="/chat" agent={IDEA_PARTNER}>
            <ChatPage
              messages={hookMessages(f)}
              streaming={streaming}
              draft={draft}
              canvasWidth={canvasWidth}
              canvas={doc ? <Canvas doc={doc} /> : null}
            />
          </AppShell>
        </AppWindow>
      </Camera>
      {chip > 0 && (
        <div
          className="mono absolute flex flex-col gap-3 rounded-2xl border border-border bg-background/95 px-6 py-5 text-[19px] shadow-xl"
          style={{
            left: 1430,
            top: 300,
            width: 400,
            opacity: chip,
            transform: `translateX(${(1 - chip) * 24}px)`,
          }}
        >
          <span className="text-[14px] tracking-[0.18em] text-muted-foreground uppercase">
            This turn
          </span>
          <div className="flex justify-between">
            <span className="text-muted-foreground">held</span>
            <span className="line-through decoration-muted-foreground/60">
              {usd(LANDING_RUN.reservedMicros ?? 0)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">charged</span>
            <span className="font-semibold" style={{ color: "var(--success)" }}>
              {usd(LANDING_RUN.chargedMicros ?? 0)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">tokens</span>
            <span>
              {(LANDING_RUN.totalTokens ?? 0).toLocaleString("en-US")}
            </span>
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 02 · X-ray: the agent on top, the platform underneath              */
/* ------------------------------------------------------------------ */

const AGENT_CODE = [
  "export function tools(turn) {",
  "  return {",
  "    makePlan:         tool({ … }),",
  "    searchMarket:     tool({ … }),",
  "    writeIdeaCard:    tool({ … }),",
  "    unitEconomics:    tool({ … }),",
  "    buildLandingPage: tool({ … }),",
  "    publishIdea:      tool({ needsApproval: true }),",
  "  };",
  "}",
];

const LAYERS = [
  {
    title: "Chat",
    items: [
      "streaming",
      "tool cards",
      "canvas",
      "approvals",
      "citations",
      "share links",
    ],
  },
  {
    title: "Metering",
    items: [
      "worst-case holds",
      "settlement",
      "per-model pricing",
      "usage ledger",
    ],
  },
  {
    title: "Billing",
    items: ["plans", "credits", "Stripe", "trials", "paywalls"],
  },
  {
    title: "Accounts",
    items: ["sign-up", "workspaces", "teams", "roles", "invitations"],
  },
  {
    title: "Operations",
    items: ["admin console", "audit trail", "jobs", "health"],
  },
];

/**
 * Left, the one file the builder wrote. Right, what it needed around it:
 * five empty outlines while the first line reads, filled one by one as
 * Intelligo's while the second does.
 */
export function XRayScene() {
  const f = useCurrentFrame();
  const code = ease(f, [4, 26]);
  const outlines = ease(f, [30, 52]);
  return (
    <AbsoluteFill>
      <div
        className="absolute flex flex-col rounded-3xl bg-foreground p-10 text-background"
        style={{
          left: 110,
          top: 110,
          width: 760,
          height: 700,
          opacity: code,
          transform: `translateY(${(1 - code) * 30}px)`,
          boxShadow: "0 40px 80px -30px rgb(0 0 0 / 0.35)",
        }}
      >
        <span className="mono text-[20px] tracking-[0.2em] uppercase opacity-55">
          You wrote · lib/agent.ts
        </span>
        <pre className="mono mt-8 flex-1 text-[23px] leading-[1.7]">
          {AGENT_CODE.join("\n")}
        </pre>
        <span className="mono text-[20px] opacity-55">
          a prompt and eight tools · 168 lines
        </span>
      </div>
      <div
        className="absolute grid grid-cols-2 gap-5"
        style={{
          left: 920,
          top: 110,
          width: 890,
          height: 700,
          gridTemplateRows: "repeat(3, 1fr)",
        }}
      >
        {LAYERS.map((layer, i) => {
          const fill = ease(f, [160 + i * 9, 178 + i * 9]);
          return (
            <div
              key={layer.title}
              className={cn(
                "relative flex flex-col justify-between rounded-3xl p-7",
                i === 0 && "col-span-2",
              )}
              style={{
                opacity: outlines,
                border: `2px ${fill > 0.5 ? "solid" : "dashed"} color-mix(in oklab, var(--foreground) ${Math.round(18 + fill * 10)}%, transparent)`,
                background: `color-mix(in oklab, var(--card) ${Math.round(fill * 100)}%, transparent)`,
                boxShadow:
                  fill > 0
                    ? `0 20px 50px -25px rgb(0 0 0 / ${0.25 * fill})`
                    : undefined,
              }}
            >
              <div className="flex items-baseline justify-between">
                <span
                  className="heading text-[40px] font-semibold tracking-tight"
                  style={{ opacity: 0.35 + 0.65 * fill }}
                >
                  {layer.title}
                </span>
                <span
                  className="mono text-[17px] tracking-[0.18em] text-muted-foreground uppercase"
                  style={{ opacity: fill }}
                >
                  Intelligo
                </span>
              </div>
              <div
                className="flex flex-wrap gap-2.5"
                style={{ opacity: 0.25 + 0.75 * fill }}
              >
                {layer.items.map((item) => (
                  <span
                    key={item}
                    className="rounded-full border border-border px-3.5 py-1 text-[19px] text-muted-foreground"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 03 · One command                                                   */
/* ------------------------------------------------------------------ */

const ITEMS =
  "intelligo route-error team-settings pricing usage invitation-accept app-shell settings-shell workspace-settings auth-login auth-signup auth-password-reset auth-email-verification language-switcher trial-banner notifications checkout billing-settings feature-gating payment-poll profile-settings onboarding dashboard artifacts privacy-settings chat chat-panel chat-widget chat-share admin-console".split(
    " ",
  );

type TermLine = { at: number; text: string; tone?: "cmd" | "dim" | "ok" };

const COMMAND = "pnpm dlx @intelligo-dev/cli create my-app --all";

const TERM: TermLine[] = [
  { at: 50, text: "› pnpm install" },
  { at: 58, text: "Done in 20.4s using pnpm v11.5.1", tone: "dim" },
  {
    at: 64,
    text: "› pnpm exec intelligo sync intelligo route-error team-settings pricing usage … --force",
  },
  ...ITEMS.map((item, i) => ({
    at: 70 + Math.round(i * 2.6),
    text: `› shadcn add ${item}`,
  })),
  {
    at: 152,
    text: "Registry 1.3.0-next.2: 86 item(s), 343 file(s) — 317 current, 26 seam",
  },
  {
    at: 160,
    text: "✓ every installed file is the registry's, seams aside",
    tone: "ok",
  },
  { at: 172, text: "$ pnpm dev", tone: "cmd" },
  {
    at: 180,
    text: "▲ Next.js 16.3.8 (Turbopack)   - Local: http://localhost:3000",
    tone: "dim",
  },
  { at: 186, text: "✓ Ready in 394ms", tone: "ok" },
];

function Terminal({ f }: { f: number }) {
  const lines = TERM.filter((l) => f >= l.at).slice(-17);
  return (
    <div className="mono flex h-full flex-col justify-end gap-1.5 px-8 py-6 text-[19px] leading-snug">
      <div className="text-white">
        <span className="text-white/40">$ </span>
        {typed(f, 8, 44, COMMAND)}
        {f < 48 && (
          <span className="ml-0.5 inline-block h-5 w-2.5 translate-y-0.5 bg-white/80" />
        )}
      </div>
      {lines.map((line, i) => (
        <div
          key={i}
          className={cn(
            "truncate",
            line.tone === "dim" && "text-white/45",
            line.tone === "ok" && "text-emerald-400",
            line.tone === "cmd" && "text-white",
            !line.tone && "text-white/75",
          )}
        >
          {line.text}
        </div>
      ))}
    </div>
  );
}

export function CommandScene() {
  const f = useCurrentFrame();
  const swap = ease(f, [196, 228], [0, 1], "inOut");
  return (
    <AbsoluteFill>
      <Window
        dark
        width={1280}
        height={720}
        address="~/code"
        style={{
          left: 320,
          top: 120 - swap * 40,
          opacity: 1 - swap,
          transform: `scale(${1 - swap * 0.08})`,
        }}
      >
        <Terminal f={f} />
      </Window>
      {swap > 0 && (
        <Camera {...WIDE}>
          <AppWindow
            address="localhost:3000/dashboard"
            style={{
              opacity: swap,
              transform: `translateY(${(1 - swap) * 60}px)`,
            }}
          >
            <AppShell pathname="/dashboard">
              <DashboardPage />
            </AppShell>
          </AppWindow>
        </Camera>
      )}
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 04 · Ask first: the publish call waits on the approval card        */
/* ------------------------------------------------------------------ */

const A = {
  click: 104,
  responded: 110,
  done: 122,
  text: [128, 200] as [number, number],
};

export function ApprovalScene() {
  const f = useCurrentFrame();
  const state =
    f < A.click
      ? "approval-requested"
      : f < A.done
        ? "approval-responded"
        : "output-available";
  const parts: unknown[] = [
    {
      ...PUBLISH_PART,
      state,
      approval:
        state === "approval-requested"
          ? { id: "film-approval" }
          : { id: "film-approval", approved: true },
      output: state === "output-available" ? PUBLISH_PART.output : undefined,
    },
  ];
  if (f >= A.text[0])
    parts.push({
      type: "text",
      text: streamed(f, A.text[0], A.text[1], PUBLISH_TEXT),
    });
  const messages = [
    asMessage("p-u", "user", [{ type: "text", text: PUBLISH_ASK }]),
    asMessage("p-a", "assistant", parts),
  ];
  const cam = cameraAt(f, [
    [0, { x: 1060, y: 620, zoom: 1.0 }],
    [40, { x: 1060, y: 700, zoom: 1.45 }],
  ]);
  return (
    <AbsoluteFill>
      <Camera {...cam}>
        <AppWindow address="localhost:3000/chat">
          <AppShell pathname="/chat" agent={IDEA_PARTNER}>
            <ChatPage
              messages={messages}
              streaming={f >= A.done && f < A.text[1]}
            />
          </AppShell>
        </AppWindow>
        <Cursor
          path={[
            [44, { x: 1250, y: 850 }],
            [96, { x: 1196, y: 722 }],
          ]}
          clickAt={A.click}
        />
      </Camera>
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 05 · Every run priced: held, then settled on the usage page        */
/* ------------------------------------------------------------------ */

export function PricedScene() {
  const f = useCurrentFrame();
  const settle = 126;
  const newest = EXECUTIONS.filter((e) => e.status === "succeeded").at(-1)!;
  const settled = f >= settle ? 1 : 0;
  const glow = ease(f, [10, 30]) * (1 - ease(f, [200, 240]));
  const cam = cameraAt(f, [
    [0, WIDE],
    [36, { x: 980, y: 560, zoom: 1.12 }],
  ]);
  const chip = ease(f, [40, 56]);
  const flip = ease(f, [settle, settle + 12]);
  return (
    <AbsoluteFill>
      <Camera {...cam}>
        <AppWindow address="localhost:3000/usage">
          <AppShell pathname="/usage">
            <UsagePage settled={settled} glow={glow} />
          </AppShell>
        </AppWindow>
      </Camera>
      {chip > 0 && (
        <Chip
          style={{
            left: 960,
            top: 760,
            opacity: chip,
            transform: "translateX(-50%)",
          }}
        >
          <span className="text-muted-foreground">newest run · held</span>
          <span
            className={cn(
              flip > 0.5 && "line-through decoration-muted-foreground/60",
            )}
          >
            {usd(newest.reservedMicros ?? 0)}
          </span>
          {flip > 0 && (
            <span style={{ opacity: flip }} className="flex items-center gap-2">
              <span className="text-muted-foreground">→ charged</span>
              <span
                className="font-semibold"
                style={{ color: "var(--success)" }}
              >
                {usd(newest.chargedMicros ?? 0)}
              </span>
            </span>
          )}
        </Chip>
      )}
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 06 · Never unpaid: the 402, the banner, the upgrade                */
/* ------------------------------------------------------------------ */

const MEAL_PITCH =
  "Idea: an AI meal planner for diabetics. Pressure-test it, with the idea card and unit economics.";

export function UnpaidScene() {
  const f = useCurrentFrame();
  const sent = 58;
  const blocked = 66;
  const toPricing = ease(f, [138, 156], [0, 1], "inOut");
  const messages =
    f >= sent
      ? [asMessage("m-u", "user", [{ type: "text", text: MEAL_PITCH }])]
      : [];
  const chip = ease(f, [blocked + 6, blocked + 20]) * (1 - toPricing);
  return (
    <AbsoluteFill>
      <Camera {...WIDE}>
        <AppWindow
          address={
            toPricing > 0.5 ? "localhost:3000/pricing" : "localhost:3000/chat"
          }
        >
          {toPricing < 1 && (
            <AppShell
              pathname="/chat"
              agent={IDEA_PARTNER}
              style={{ opacity: 1 - toPricing }}
            >
              <ChatPage
                messages={messages}
                streaming={false}
                draft={f < sent ? typed(f, 6, 50, MEAL_PITCH) : ""}
                disabled={f >= blocked}
                banner={f >= blocked ? <OutOfCredits /> : null}
              />
            </AppShell>
          )}
          {toPricing > 0 && (
            <AppShell pathname="/pricing" style={{ opacity: toPricing }}>
              <PricingPage highlight={ease(f, [168, 190])} />
            </AppShell>
          )}
        </AppWindow>
        {toPricing > 0 && (
          <Cursor
            path={[
              [176, { x: 1300, y: 760 }],
              [212, { x: 1330, y: 552 }],
            ]}
            clickAt={220}
          />
        )}
      </Camera>
      {chip > 0 && (
        <Chip
          style={{
            left: 960,
            top: 26,
            opacity: chip,
            transform: "translateX(-50%)",
          }}
        >
          <span>POST /api/chat</span>
          <span className="font-semibold">402</span>
          <span className="text-muted-foreground">
            · 82 ms · model never called
          </span>
        </Chip>
      )}
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 07 · Your margin: the admin console's revenue page                 */
/* ------------------------------------------------------------------ */

export function MarginScene() {
  const f = useCurrentFrame();
  const cam = cameraAt(f, [
    [0, WIDE],
    [50, { x: 1060, y: 520, zoom: 1.15 }],
  ]);
  return (
    <AbsoluteFill>
      <Camera {...cam}>
        <AppWindow address="localhost:3000/admin/revenue">
          <AdminRevenue focus={ease(f, [56, 80])} />
        </AppWindow>
      </Camera>
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 08 · Yours to change: one seam edited, sync says nothing drifted   */
/* ------------------------------------------------------------------ */

function ConfigEditor({ f }: { f: number }) {
  const typedName = f < 40 ? "Assistant" : typed(f, 50, 80, "Idea Partner");
  const typedIcon = f >= 84 ? ', icon: "💡"' : "";
  const lines: ReactNode[] = [
    <span key="1">
      <span className="text-white/40">// lib/chat-config.tsx — yours</span>
    </span>,
    <span key="2">
      <span className="text-sky-300">export const</span> chatConfig: ChatConfig
      = {"{"}
    </span>,
    <span key="3">
      {"  agent: { name: "}
      <span className="text-amber-200">"{typedName}"</span>
      <span className="text-amber-200">{typedIcon}</span>
      {" },"}
    </span>,
    <span key="4">
      {'  starters: ["Pressure-test my idea", "Size the market"],'}
    </span>,
    <span key="5">{"};"}</span>,
  ];
  return (
    <div className="mono flex flex-col gap-2 px-8 py-7 text-[21px] leading-relaxed whitespace-pre text-white/85">
      {lines}
    </div>
  );
}

export function YoursScene() {
  const f = useCurrentFrame();
  const renamed = f >= 96;
  const ring = ease(f, [96, 106]) * (1 - ease(f, [150, 180]));
  const sync = f >= 136;
  return (
    <AbsoluteFill>
      <Window
        dark
        width={800}
        height={330}
        address="lib/chat-config.tsx"
        style={{ left: 60, top: 90 }}
      >
        <ConfigEditor f={f} />
      </Window>
      <Window
        dark
        width={800}
        height={230}
        address="~/code/my-app"
        style={{ left: 60, top: 450, opacity: ease(f, [126, 140]) }}
      >
        <div className="mono flex flex-col gap-2 px-8 py-6 text-[19px] text-white/75">
          <div className="text-white">
            <span className="text-white/40">$ </span>
            {typed(f, 140, 160, "pnpm exec intelligo sync --check")}
          </div>
          {sync && f >= 166 && (
            <div>
              Registry 1.3.0-next.2: 86 item(s), 343 file(s) — 317 current, 26
              seam
            </div>
          )}
          {sync && f >= 172 && (
            <div className="text-emerald-400">
              ✓ every installed file is the registry's, seams aside
            </div>
          )}
        </div>
      </Window>
      <div
        className="absolute overflow-hidden"
        style={{
          left: 900,
          top: 90,
          width: APP_W * 0.68,
          height: (APP_H + 40) * 0.68,
        }}
      >
        <div
          style={{
            transform: "scale(0.68)",
            transformOrigin: "0 0",
            width: APP_W,
            height: APP_H + 40,
            position: "relative",
          }}
        >
          <Window
            width={APP_W}
            height={APP_H + 40}
            address="localhost:3000/dashboard"
            style={{ left: 0, top: 0 }}
          >
            <AppShell
              pathname="/dashboard"
              agent={renamed ? IDEA_PARTNER : { name: "Assistant" }}
              agentRing={ring}
            >
              <DashboardPage />
            </AppShell>
          </Window>
        </div>
      </div>
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 09 · What will you build: one framework, three products            */
/* ------------------------------------------------------------------ */

const PRODUCTS = [
  {
    label: "Idea validator",
    note: "English",
    locale: "en" as const,
    agent: IDEA_PARTNER,
  },
  {
    label: "Student advisor",
    note: "Монгол хэл",
    locale: "mn" as const,
    agent: { name: "Их сургуулийн зөвлөх", icon: "🎓" },
  },
  {
    label: "Support copilot",
    note: "English",
    locale: "en" as const,
    agent: { name: "Support Assistant", icon: "🎧" },
  },
];

export function BuildsScene() {
  const f = useCurrentFrame();
  const scale = 0.37;
  const w = APP_W * scale;
  const h = (APP_H + 40) * scale;
  const gap = 48;
  const left = (1920 - (3 * w + 2 * gap)) / 2;
  return (
    <AbsoluteFill>
      {PRODUCTS.map((product, i) => {
        const enter = ease(f, [8 + i * 10, 38 + i * 10]);
        return (
          <div
            key={product.label}
            className="absolute"
            style={{
              left: left + i * (w + gap),
              top: 230 + (1 - enter) * 60,
              width: w,
              opacity: enter,
            }}
          >
            <div
              className="relative overflow-hidden rounded-[14px]"
              style={{ width: w, height: h }}
            >
              <div
                style={{
                  transform: `scale(${scale})`,
                  transformOrigin: "0 0",
                  width: APP_W,
                  height: APP_H + 40,
                  position: "relative",
                }}
              >
                <FilmProviders locale={product.locale}>
                  <Window
                    width={APP_W}
                    height={APP_H + 40}
                    address="localhost:3000"
                    style={{ left: 0, top: 0 }}
                  >
                    {i === 0 ? (
                      <AppShell pathname="/chat" agent={product.agent}>
                        <ChatPage
                          messages={hookMessages(HOOK_END)}
                          streaming={false}
                          canvasWidth={600}
                          canvas={<Canvas doc={hookCanvas(HOOK_END)!} />}
                        />
                      </AppShell>
                    ) : (
                      <AppShell pathname="/dashboard" agent={product.agent}>
                        <DashboardPage />
                      </AppShell>
                    )}
                  </Window>
                </FilmProviders>
              </div>
            </div>
            <div className="mt-6 flex items-baseline justify-between px-1">
              <span className="heading text-[30px] font-semibold">
                {product.label}
              </span>
              <span className="mono text-[17px] text-muted-foreground">
                {product.note}
              </span>
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

/* ------------------------------------------------------------------ */
/* 10 · End card                                                      */
/* ------------------------------------------------------------------ */

export function EndScene() {
  const f = useCurrentFrame();
  const a = ease(f, [6, 26]);
  const b = ease(f, [30, 50]);
  const c = ease(f, [64, 84]);
  return (
    <AbsoluteFill className="items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className="heading text-[96px] leading-none font-semibold tracking-tight"
          style={{ opacity: a, transform: `translateY(${(1 - a) * 18}px)` }}
        >
          You build the agent.
        </span>
        <span
          className="heading text-[96px] leading-none font-semibold tracking-tight text-muted-foreground"
          style={{ opacity: b, transform: `translateY(${(1 - b) * 18}px)` }}
        >
          Intelligo is everything around it.
        </span>
        <div
          className="mt-14 flex flex-col items-center gap-5"
          style={{ opacity: c }}
        >
          <span className="mono rounded-xl border border-border bg-card px-7 py-4 text-[28px]">
            <span className="text-muted-foreground">$ </span>
            pnpm dlx @intelligo-dev/cli create my-app
          </span>
          <span className="mono text-[20px] tracking-[0.12em] text-muted-foreground uppercase">
            intelligo.dev · open source · Apache-2.0
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
}
