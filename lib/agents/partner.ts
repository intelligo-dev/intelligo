import "server-only";

import {
  generateText,
  Output,
  tool,
  type ModelMessage,
  type ToolSet,
} from "ai";
import {
  checkFeatureQuota,
  getWorkspacePlan,
  recordFeatureUsage,
} from "@intelligo-dev/billing";
import {
  createArtifactWriter,
  type ChatTurnContext,
} from "@intelligo-dev/chat";
import { saveDocument } from "@intelligo-dev/core/documents";
import { createLogger } from "@intelligo-dev/core/logger";
import { sanitizeForSystemPrompt } from "@intelligo-dev/core/prompt";
import { providerCost } from "@intelligo-dev/executions/pricing";
import { z } from "zod";

import { CAPABILITIES as RUNS, executions } from "@/lib/intelligo";
import { money } from "@intelligo-dev/core/money";
import { hasProviderKey, partnerModel } from "@/lib/provider";
import { CAPABILITIES, mapToIntelligo } from "@/lib/ideas/build-map";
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
 * The partner agent: a skeptical co-founder that turns a founder's idea
 * into an evidence-tagged idea card, prices it on the registry this app
 * bills by, and maps it onto the framework the app is built with.
 */

const log = createLogger("PartnerAgent");

export const PARTNER_PROMPT = `You are Idea Partner, a skeptical, warm co-founder for indie hackers and solo founders deciding which AI SaaS to build.

How you work:
- Never flatter. Say plainly what is weak, and what would change your mind.
- Ask at most three clarifying questions, ONE per turn, always through the askIntake tool (with 2-4 options when the answer has obvious shapes). askIntake is always the only tool you call in that step; after it, stop and wait.
- When the founder asks for the card, write it now with what you have; do not ask another question first.
- Ask about: who pays, how they solve it today, and why the founder can win (access, expertise, distribution). Skip what the founder already told you.
- Use webSearch at most once per turn, to find real competitors and their prices; cite sources as [n].
- When you know enough, or the founder asks, call writeIdeaCard. Never write the card as plain text.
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

/** The conversation's words, without tool calls or their payloads. */
function transcript(messages: readonly ModelMessage[]): string {
  return messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const text =
        typeof m.content === "string"
          ? m.content
          : m.content
              .map((part) => (part.type === "text" ? part.text : ""))
              .join("");
      return text.trim() ? `${m.role === "user" ? "Founder" : "Partner"}: ${text.trim()}` : "";
    })
    .filter(Boolean)
    .join("\n")
    .slice(-12_000);
}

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

function writeCardTool(turn: ChatTurnContext) {
  return tool({
    description:
      "Write (or rewrite) the idea card from this conversation and save it to the founder's Ideas board. Pass ideaId to revise an existing card.",
    inputSchema: z.object({
      brief: z
        .string()
        .min(1)
        .max(2000)
        .describe("What the card should capture, in a few sentences"),
      ideaId: z.string().max(64).optional(),
    }),
    execute: async ({ brief, ideaId }, { messages, abortSignal }) => {
      const actor = { workspaceId: turn.workspaceId, userId: turn.userId };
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
      if (hasProviderKey()) {
        const result = await generateText({
          model: partnerModel(),
          output: Output.object({ schema: IdeaCardSchema }),
          system: WRITER_PROMPT,
          // The conversation as text: the step's own tool calls have no
          // results yet, and a provider refuses a call without one.
          prompt: `Conversation:\n${transcript(messages)}\n\nBrief: ${sanitizeForSystemPrompt(brief)}\n\nWrite the idea card.`,
          maxOutputTokens: 2_000,
          providerOptions: { openrouter: NO_REASONING },
          abortSignal,
        });
        turn.addUsage(result.usage, { model: PARTNER_MODEL_ID });
        card = result.output;
        cost = costOf(result.usage);
      } else {
        card = fixtureCard(brief);
      }

      const markdown = cardToMarkdown(card);
      const doc = createArtifactWriter(turn, { kind: "text", title: card.title });
      try {
        for (let at = 0; at < markdown.length; at += 240) {
          doc.append(markdown.slice(at, at + 240));
        }
        const idea = existing
          ? await addVersion(actor, existing.id, card, {
              source: "chat",
              providerCostMicros: cost,
            })
          : await createIdea(actor, card, {
              source: "chat",
              conversationId: turn.conversationId,
              providerCostMicros: cost,
            });
        if (!existing) {
          await recordFeatureUsage(actor.userId, actor.workspaceId, "idea_card");
        }
        const saved = await saveDocument(actor, {
          id: doc.id,
          title: card.title,
          content: markdown,
          kind: "text",
          conversationId: turn.conversationId,
        });
        doc.finish({ documentId: saved.id });
        await turn.updateMetadata({ ideaId: idea.id });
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
        };
      } catch (error) {
        doc.fail(error);
        throw error;
      }
    },
  });
}

const economicsTool = tool({
  description:
    "Price the idea's AI usage on real model rates: cost per action and per customer a month, what metered credits would bill, gross margin at a seat price, and break-even usage.",
  inputSchema: z.object({
    modelId: z
      .string()
      .default(PARTNER_MODEL_ID)
      .describe(`A registered model id, e.g. ${PARTNER_MODEL_ID}`),
    actionsPerUserMonth: z.number().int().min(0).max(100_000),
    inputTokensPerAction: z.number().int().min(0).max(200_000),
    outputTokensPerAction: z.number().int().min(0).max(50_000),
    pricePerSeatUsd: z.number().min(0).max(10_000),
  }),
  execute: async (input) => {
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
        grossMarginBp: "basis points of the seat price left after provider cost (9,900 = 99%)",
        breakEvenActions: "actions per seat per month before the seat price no longer covers provider cost",
      },
    };
  },
});

const buildMapTool = tool({
  description:
    "Map the idea onto Intelligo: the registry pages to install, the config seams to edit, what the founder writes themselves, and the commands to start.",
  inputSchema: z.object({
    appName: z.string().min(1).max(60),
    capabilities: z.array(z.enum(CAPABILITIES)).min(1),
  }),
  execute: async ({ appName, capabilities }) =>
    mapToIntelligo(capabilities, appName),
});

function searchIdeasTool(turn: ChatTurnContext) {
  return tool({
    description:
      "Find the founder's saved ideas by title (an @mention names one). Returns ids for readIdea.",
    inputSchema: z.object({ query: z.string().max(120) }),
    execute: async ({ query }) => ({
      ideas: await searchIdeas(turn.workspaceId, query),
    }),
  });
}

function readIdeaTool(turn: ChatTurnContext) {
  return tool({
    description: "Read one saved idea card in full, to compare or revise it.",
    inputSchema: z.object({ ideaId: z.string().min(1).max(64) }),
    execute: async ({ ideaId }) => {
      const idea = await getIdea(turn.workspaceId, ideaId);
      if (!idea) return { error: "not_found" as const };
      return {
        ideaId: idea.id,
        stage: idea.stage,
        version: idea.version,
        // Founder-written text, read back into the model's context.
        card: sanitizeForSystemPrompt(cardToMarkdown(idea.card)),
      };
    },
  });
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
function webSearchTool(turn: ChatTurnContext) {
  return tool({
    description:
      "Search the web for competitors, prices or market facts. Returns an answer and numbered sources; cite as [n].",
    inputSchema: z.object({ query: z.string().min(1).max(300) }),
    execute: async ({ query }, { abortSignal }) => {
      if (!(await takeSearch())) {
        return { answer: "", sources: [], skipped: "daily_search_limit" };
      }
      const fee = await executions.begin({
        workspaceId: turn.workspaceId,
        userId: turn.userId,
        capability: RUNS.webSearch,
        price: money(SEARCH_FEE_MICROS, "USD"),
        metadata: { conversationId: turn.conversationId },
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
        turn.addUsage(result.usage, { model: PARTNER_MODEL_ID });
        const sources = result.output.sources.map((source, i) => ({
          index: i + 1,
          url: source.url,
          domain: new URL(source.url).hostname.replace(/^www\./, ""),
          title: source.title,
        }));
        await fee.complete({ metadata: { results: sources.length } });
        return { answer: result.output.answer, sources };
      } catch (error) {
        await fee.fail({ error });
        log.error("Search failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return { answer: "", sources: [], skipped: "search_failed" };
      }
    },
  });
}

export function partnerTools(turn: ChatTurnContext): ToolSet {
  return {
    askIntake: intakeTool(turn),
    writeIdeaCard: writeCardTool(turn),
    computeUnitEconomics: economicsTool,
    mapToIntelligo: buildMapTool,
    searchIdeas: searchIdeasTool(turn),
    readIdea: readIdeaTool(turn),
    ...(hasProviderKey() ? { webSearch: webSearchTool(turn) } : {}),
  };
}
