import "server-only";

import { randomUUID } from "node:crypto";

import { generateText, Output, tool, type ToolSet } from "ai";
import {
  checkFeatureQuota,
  getWorkspacePlan,
  recordFeatureUsage,
} from "@intelligo-dev/billing";
import {
  createArtifactWriter,
  type ChatTurnContext,
  type TokenUsage,
} from "@intelligo-dev/chat";
import { saveDocument } from "@intelligo-dev/core/documents";
import { createLogger } from "@intelligo-dev/core/logger";
import { sanitizeForSystemPrompt } from "@intelligo-dev/core/prompt";
import { providerCost } from "@intelligo-dev/executions/pricing";
import { z } from "zod";

import { CAPABILITIES as RUNS, executions } from "@/lib/intelligo";
import { money } from "@intelligo-dev/core/money";
import type { PartnerActor } from "@/lib/agents/eve-auth";
import {
  forModel,
  PARTNER_TOOLS,
  transcript,
  type PartnerToolName,
} from "@/lib/agents/partner-schemas";
import { hasProviderKey, partnerModel } from "@/lib/provider";
import { mapToIntelligo } from "@/lib/ideas/build-map";
import { cardToMarkdown, IdeaCardSchema } from "@/lib/ideas/card";
import { computeUnitEconomics } from "@/lib/ideas/economics";
import { fixtureCard } from "@/lib/ideas/fixture";
import { takeSearch } from "@/lib/ideas/search-quota";
import {
  addVersion,
  createIdea,
  getIdea,
  searchIdeas,
} from "@/lib/ideas/service";
import {
  PARTNER_MODEL_ID,
  SEARCH_FEE_MICROS,
  SEARCH_RESULTS,
} from "@/lib/models";

/**
 * The partner agent: a skeptical co-founder that talks an idea through
 * with the founder and, when asked, turns it into an evidence-tagged idea
 * card, prices it on the registry this app bills by, and maps it onto the
 * framework the app is built with.
 *
 * The conversation runs on eve (`agent/`) when `ANTHROPIC_API_KEY` is set,
 * and on `streamText` with the tools below otherwise. Either way the tools'
 * work is done here: eve's tools call it through `app/api/partner/tools`.
 * The card writer and the search are structured-output calls on OpenRouter.
 */

const log = createLogger("PartnerAgent");

/** The `streamText` partner's prompt; eve's is `agent/instructions.md`. */
export const PARTNER_PROMPT = `You are Idea Partner, a skeptical, warm co-founder for indie hackers and solo founders deciding which AI SaaS to build.

How you work:
- This is a conversation, not a form. Think the idea through with the founder: push on who pays, how they solve it today, why the founder can win, what is weak and what would change your mind. Take as many turns as the idea needs.
- Ask ONE question per turn. When the answer has obvious shapes, ask it through the askIntake tool (2-4 options); askIntake is always the only tool you call in that step; after it, stop and wait. Otherwise just ask in your reply.
- Never flatter. Say plainly what is weak.
- Write the card only when the founder asks for it, by calling writeIdeaCard. When you think you know enough, you may offer to write it; do not write it unasked. Never write the card as plain text.
- Use webSearch at most once per turn, to find real competitors and their prices; cite sources as [n].
- Every number comes from a tool: costs and margins from computeUnitEconomics, the build plan from mapToIntelligo. Never estimate model prices yourself.
- Claims without a source are assumptions; say so.
- Keep replies short: a few sentences or a tight list. Answer in the founder's language.`;

const WRITER_PROMPT = `You write an idea card from a founder conversation. Be skeptical and specific.
- evidence: claims with a sourceUrl only when a source in the conversation backs them; everything else isAssumption=true.
- competitors: only ones named in the conversation or its search results; never invent URLs.
- usage: realistic AI actions per active customer per month and tokens per action for this product.
- pricing.tiers priceMicros: monthly USD price per seat in micros (19 USD = 19000000).
- verdict: go (clear pain, reachable buyers, a wedge), pivot (something real but the angle is off), kill (no pain or no buyer).
- score 0-100: pain x willingness to pay x reachability x fit for AI.`;

/**
 * Haiku reasons by default, and reasoning bills as output: off for every
 * call here, where the work is extraction and short replies.
 */
export const NO_REASONING = { reasoning: { enabled: false } };

function costOf(usage: {
  inputTokens?: number;
  outputTokens?: number;
}): number {
  if (!hasProviderKey()) return 0;
  return providerCost(
    PARTNER_MODEL_ID,
    usage.inputTokens ?? 0,
    usage.outputTokens ?? 0
  ).amount;
}

function tokensOf(usage: {
  inputTokens?: number;
  outputTokens?: number;
}): TokenUsage {
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

type Input<N extends PartnerToolName> = z.infer<
  (typeof PARTNER_TOOLS)[N]["inputSchema"]
>;

// ---------------------------------------------------------------------------
// The tools' work
// ---------------------------------------------------------------------------

async function writeCard(
  actor: PartnerActor,
  { brief, ideaId }: Input<"writeIdeaCard">,
  conversation: string,
  abortSignal?: AbortSignal
) {
  const existing = ideaId ? await getIdea(actor.workspaceId, ideaId) : null;
  // A new card counts against the plan once it is saved, so a failed
  // write costs the founder nothing; the check up front keeps a
  // founder at the limit from paying for a card they cannot keep.
  if (!existing) {
    const plan = await getWorkspacePlan(actor.workspaceId);
    const quota = await checkFeatureQuota(
      actor.userId,
      actor.workspaceId,
      plan,
      "idea_card"
    );
    if (!quota.allowed) {
      return {
        error: "limit_reached" as const,
        used: quota.used,
        limit: quota.limit,
      };
    }
  }

  let card;
  let cost = 0;
  let tokens: TokenUsage | undefined;
  if (hasProviderKey()) {
    const result = await generateText({
      model: partnerModel(),
      output: Output.object({ schema: IdeaCardSchema }),
      system: WRITER_PROMPT,
      // The conversation as text: the step's own tool calls have no
      // results yet, and a provider refuses a call without one.
      prompt: `Conversation:\n${conversation}\n\nBrief: ${sanitizeForSystemPrompt(brief)}\n\nWrite the idea card.`,
      maxOutputTokens: 2_000,
      providerOptions: { openrouter: NO_REASONING },
      abortSignal,
    });
    tokens = tokensOf(result.usage);
    card = result.output;
    cost = costOf(result.usage);
  } else {
    card = fixtureCard(brief);
  }

  const markdown = cardToMarkdown(card);
  const idea = existing
    ? await addVersion(actor, existing.id, card, {
        source: "chat",
        providerCostMicros: cost,
      })
    : await createIdea(actor, card, {
        source: "chat",
        conversationId: actor.conversationId,
        providerCostMicros: cost,
      });
  if (!existing) {
    await recordFeatureUsage(actor.userId, actor.workspaceId, "idea_card");
  }
  const saved = await saveDocument(actor, {
    id: randomUUID(),
    title: card.title,
    content: markdown,
    kind: "text",
    conversationId: actor.conversationId,
  });
  return {
    ideaId: idea.id,
    version: idea.version,
    title: card.title,
    verdict: card.verdict,
    score: card.score,
    costMicros: cost,
    documentId: saved.id,
    usage: card.usage,
    tiers: card.pricing.tiers,
    markdown,
    ...(tokens ? { tokens } : {}),
  };
}

function unitEconomics(input: Input<"computeUnitEconomics">) {
  const result = computeUnitEconomics({
    modelId: input.modelId,
    actionsPerUserMonth: input.actionsPerUserMonth,
    inputTokensPerAction: input.inputTokensPerAction,
    outputTokensPerAction: input.outputTokensPerAction,
    pricePerSeatMicros: Math.round(input.pricePerSeatUsd * 1_000_000),
  });
  if (!result.ok) return result;
  return {
    ...result,
    // Read by the model: amounts are USD micros (1,000,000 = $1).
    explain: {
      costPerActionMicros: "what one AI action costs the model provider",
      costPerUserMonthMicros: "provider cost of one customer's month",
      chargedPerUserMonthMicros:
        "what that month would bill if the founder resold usage as metered credits at the margin (an alternative to a flat seat price, not added to it)",
      grossMarginBp:
        "basis points of the seat price left after provider cost (9,900 = 99%)",
      breakEvenActions:
        "actions per seat per month before the seat price no longer covers provider cost",
    },
  };
}

async function readIdea(actor: PartnerActor, { ideaId }: Input<"readIdea">) {
  const idea = await getIdea(actor.workspaceId, ideaId);
  if (!idea) return { error: "not_found" as const };
  return {
    ideaId: idea.id,
    stage: idea.stage,
    version: idea.version,
    // Founder-written text, read back into the model's context.
    card: sanitizeForSystemPrompt(cardToMarkdown(idea.card)),
  };
}

const SearchAnswer = z.object({
  answer: z.string().max(1200),
  sources: z
    .array(z.object({ url: z.string().url(), title: z.string().max(200) }))
    .max(SEARCH_RESULTS),
});

/**
 * A web search through OpenRouter's search plugin on the partner model,
 * one call per use, while today's search allowance lasts. Its tokens
 * settle with the turn; the plugin's per-result fee is an execution of its
 * own at a fixed price — resold at cost — so it is held against the
 * workspace's allowance and the deployment cap like any run, charged to
 * the workspace's ledger once the search answers, and released if it fails.
 */
async function webSearch(
  actor: PartnerActor,
  { query }: Input<"webSearch">,
  abortSignal?: AbortSignal
) {
  if (!(await takeSearch())) {
    return { answer: "", sources: [], skipped: "daily_search_limit" };
  }
  const fee = await executions.begin({
    workspaceId: actor.workspaceId,
    userId: actor.userId,
    capability: RUNS.webSearch,
    price: money(SEARCH_FEE_MICROS, "USD"),
    metadata: { conversationId: actor.conversationId },
  });
  if (!fee.allowed) {
    return { answer: "", sources: [], skipped: fee.code ?? "refused" };
  }
  try {
    const result = await generateText({
      model: partnerModel(),
      output: Output.object({ schema: SearchAnswer }),
      system:
        "Answer from the web results you were given, in under 120 words: names, prices and one-line positioning. List only sources that appear in those results, with their exact URLs.",
      prompt: query,
      maxOutputTokens: 900,
      providerOptions: {
        openrouter: {
          ...NO_REASONING,
          plugins: [{ id: "web", engine: "exa", max_results: SEARCH_RESULTS }],
        },
      },
      abortSignal,
    });
    const sources = result.output.sources.map((source, i) => ({
      index: i + 1,
      url: source.url,
      domain: new URL(source.url).hostname.replace(/^www\./, ""),
      title: source.title,
    }));
    await fee.complete({ metadata: { results: sources.length } });
    return {
      answer: result.output.answer,
      sources,
      tokens: tokensOf(result.usage),
    };
  } catch (error) {
    await fee.fail({ error });
    log.error("Search failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { answer: "", sources: [], skipped: "search_failed" };
  }
}

/**
 * One tool call for `actor`, with an input already validated against its
 * schema. `conversation` is the transcript the card writer reads.
 */
export async function runPartnerTool(
  actor: PartnerActor,
  name: PartnerToolName,
  input: unknown,
  {
    conversation = "",
    abortSignal,
  }: { conversation?: string; abortSignal?: AbortSignal } = {}
): Promise<unknown> {
  switch (name) {
    case "writeIdeaCard":
      return writeCard(
        actor,
        input as Input<"writeIdeaCard">,
        conversation,
        abortSignal
      );
    case "computeUnitEconomics":
      return unitEconomics(input as Input<"computeUnitEconomics">);
    case "mapToIntelligo": {
      const { appName, capabilities } = input as Input<"mapToIntelligo">;
      return mapToIntelligo(capabilities, appName);
    }
    case "searchIdeas":
      return {
        ideas: await searchIdeas(
          actor.workspaceId,
          (input as Input<"searchIdeas">).query
        ),
      };
    case "readIdea":
      return readIdea(actor, input as Input<"readIdea">);
    case "webSearch":
      if (!hasProviderKey()) {
        return { answer: "", sources: [], skipped: "no_search_provider" };
      }
      return webSearch(actor, input as Input<"webSearch">, abortSignal);
  }
}

// ---------------------------------------------------------------------------
// What a tool's output means for the turn
// ---------------------------------------------------------------------------

type ToolTurn = Pick<ChatTurnContext, "write" | "addUsage" | "updateMetadata">;

/**
 * Settle a tool's output on the turn it ran in: bill the tokens its own
 * model call spent, and open a written card in the canvas. Shared by both
 * runtimes, so a card looks and bills the same either way.
 */
export async function applyToolOutput(
  turn: ToolTurn,
  name: string,
  output: unknown
): Promise<void> {
  if (typeof output !== "object" || output === null) return;
  const fields = output as Record<string, unknown>;
  const tokens = fields.tokens as TokenUsage | undefined;
  if (tokens && (name === "writeIdeaCard" || name === "webSearch")) {
    turn.addUsage(tokens, { model: PARTNER_MODEL_ID });
  }
  if (
    name === "writeIdeaCard" &&
    typeof fields.markdown === "string" &&
    typeof fields.documentId === "string" &&
    typeof fields.ideaId === "string"
  ) {
    const doc = createArtifactWriter(turn, {
      kind: "text",
      title: String(fields.title ?? ""),
      id: fields.documentId,
    });
    for (let at = 0; at < fields.markdown.length; at += 240) {
      doc.append(fields.markdown.slice(at, at + 240));
    }
    doc.finish({ documentId: fields.documentId });
    await turn.updateMetadata({ ideaId: fields.ideaId });
  }
}

// ---------------------------------------------------------------------------
// The `streamText` runtime's tools
// ---------------------------------------------------------------------------

function intakeTool(turn: ChatTurnContext) {
  return tool({
    description:
      "Ask the founder ONE clarifying question, shown as a card they can answer with a click. Stop after calling it.",
    inputSchema: z.object({
      prompt: z.string().min(1).max(200),
      options: z
        .array(
          z.object({
            id: z.string().min(1).max(40),
            label: z.string().min(1).max(80),
            description: z.string().max(140).optional(),
          })
        )
        .max(4)
        .optional(),
      multiple: z.boolean().optional(),
      allowFreeform: z.boolean().optional(),
    }),
    execute: async (question, { toolCallId }) => {
      turn.write({
        type: "data-chat-question",
        id: toolCallId,
        data: { id: toolCallId, ...question },
      });
      return { asked: true };
    },
  });
}

function partnerTool(turn: ChatTurnContext, name: PartnerToolName) {
  const { description, inputSchema } = PARTNER_TOOLS[name];
  const actor: PartnerActor = {
    workspaceId: turn.workspaceId,
    userId: turn.userId,
    conversationId: turn.conversationId,
  };
  return tool({
    description,
    inputSchema: inputSchema as z.ZodType<unknown>,
    execute: async (input, { messages, abortSignal }) => {
      const output = await runPartnerTool(actor, name, input, {
        conversation: transcript(messages),
        abortSignal,
      });
      await applyToolOutput(turn, name, output);
      return forModel(output);
    },
  });
}

export function partnerTools(turn: ChatTurnContext): ToolSet {
  return {
    askIntake: intakeTool(turn),
    writeIdeaCard: partnerTool(turn, "writeIdeaCard"),
    computeUnitEconomics: partnerTool(turn, "computeUnitEconomics"),
    mapToIntelligo: partnerTool(turn, "mapToIntelligo"),
    searchIdeas: partnerTool(turn, "searchIdeas"),
    readIdea: partnerTool(turn, "readIdea"),
    ...(hasProviderKey() ? { webSearch: partnerTool(turn, "webSearch") } : {}),
  };
}
