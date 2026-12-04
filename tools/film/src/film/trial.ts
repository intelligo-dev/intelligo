/**
 * The recorded trial the film replays: a fresh `intelligo create --all`
 * app on anthropic/claude-haiku-5-5, its agent pressure-testing one idea
 * (src/data/trial.json — the conversation's stored parts and the
 * workspace's executions, exported from the trial's database). Every
 * message, document and number the film shows is read from here.
 */
import type { UIMessage } from "ai";
import trial from "../data/trial.json";

type Part = { type: string; [key: string]: unknown };
type StoredMessage = { id: string; role: "user" | "assistant"; parts: Part[] };
type Execution = (typeof trial.executions)[number];

const messages = trial.messages as StoredMessage[];

function partOf(message: StoredMessage, type: string): Part {
  const part = message.parts.find((p) => p.type === type);
  if (!part) throw new Error(`trial: no ${type} in ${message.id}`);
  return part;
}

const textOf = (message: StoredMessage) =>
  message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text as string)
    .join("\n\n");

const [pitch, verdict, landingAsk, landing, , , publishAsk, publish] =
  messages as [
    StoredMessage,
    StoredMessage,
    StoredMessage,
    StoredMessage,
    StoredMessage,
    StoredMessage,
    StoredMessage,
    StoredMessage,
  ];

const input = (part: Part) => part.input as Record<string, unknown>;

export const PITCH = textOf(pitch);
export const LANDING_ASK = textOf(landingAsk);
export const PUBLISH_ASK = textOf(publishAsk);

export const PLAN = partOf(verdict, "data-chat-task").data as {
  id: string;
  title: string;
  items: { id: string; title: string }[];
};

export const SEARCH = verdict.parts.filter(
  (p) => p.type === "tool-searchMarket",
);
export const IDEA_CARD_PART = partOf(verdict, "tool-writeIdeaCard");
export const IDEA_CARD = {
  title: input(IDEA_CARD_PART).title as string,
  markdown: input(IDEA_CARD_PART).markdown as string,
};
export const ECONOMICS_PART = partOf(verdict, "tool-unitEconomics");
export const ECONOMICS_CSV = input(ECONOMICS_PART).csv as string;
export const VERDICT_TEXT = textOf(verdict);

export const LANDING_PART = partOf(landing, "tool-buildLandingPage");
export const LANDING_HTML = input(LANDING_PART).html as string;
export const LANDING_TEXT = textOf(landing);

export const PUBLISH_PART = partOf(publish, "tool-publishIdea");
export const PUBLISH_TEXT = textOf(publish);

export const asMessage = (
  id: string,
  role: "user" | "assistant",
  parts: unknown[],
): UIMessage => ({ id, role, parts: parts as UIMessage["parts"] });

/** Executions in the order they started. */
export const EXECUTIONS: Execution[] = trial.executions;
const settled = EXECUTIONS.filter((e) => e.status === "succeeded");

/** The pitch turn and the landing-page turn — the two the film follows. */
export const PITCH_RUN = settled[0]!;
export const LANDING_RUN = settled[1]!;
export const REFUSED_RUN = EXECUTIONS.find((e) => e.status === "refused")!;

export const TOTALS = {
  requests: settled.length,
  tokens: settled.reduce((s, e) => s + (e.totalTokens ?? 0), 0),
  inputTokens: settled.reduce((s, e) => s + (e.inputTokens ?? 0), 0),
  outputTokens: settled.reduce((s, e) => s + (e.outputTokens ?? 0), 0),
  chargedMicros: settled.reduce((s, e) => s + (e.chargedMicros ?? 0), 0),
};

/** The deployment's margin in the trial: 400% of cost, so cost = charge / 5. */
export const MARGIN_PERCENT = 400;
export const providerCostMicros = (charged: number) =>
  Math.round(charged / (1 + MARGIN_PERCENT / 100));

export const MODEL = "anthropic/claude-haiku-5-5";

export function usd(micros: number, digits = 4): string {
  return `$${(micros / 1_000_000).toFixed(digits)}`;
}

/** The CSV as rows of cells (the trial's file has no quoted commas). */
export const ECONOMICS_ROWS: string[][] = ECONOMICS_CSV.trim()
  .split("\n")
  .map((line) => {
    const [metric = "", value = "", ...note] = line.split(",");
    return [metric, value, note.join(",")];
  });
