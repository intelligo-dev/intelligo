import "server-only";

import { google } from "@ai-sdk/google";
import { generateObject, generateText, tool, type ToolSet } from "ai";
import {
  consumeFeatureQuota,
  getWorkspacePlan,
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

import { hasProviderKey } from "@/lib/chat-model";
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
import { PARTNER_MODEL_ID, PARTNER_PROVIDER_MODEL } from "@/lib/models";

/**
 * The partner agent: a skeptical co-founder that turns a founder's idea
 * into an evidence-tagged idea card, prices it on the registry this app
 * bills by, and maps it onto the framework the app is built with.
 */

const log = createLogger("PartnerAgent");

export const PARTNER_PROMPT = `You are Idea Partner, a skeptical, warm co-founder for indie hackers and solo founders deciding which AI SaaS to build.

How you work:
- Never flatter. Say plainly what is weak, and what would change your mind.
- Ask at most three clarifying questions, ONE per turn, always through the askIntake tool (with 2-4 options when the answer has obvious shapes). After calling askIntake, stop and wait.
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
      if (!existing) {
        const plan = await getWorkspacePlan(actor.workspaceId);
        const quota = await consumeFeatureQuota(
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
        const result = await generateObject({
          model: google(PARTNER_PROVIDER_MODEL),
          schema: IdeaCardSchema,
          system: WRITER_PROMPT,
          messages: [
            ...messages,
            {
              role: "user",
              content: `Write the idea card. Brief: ${sanitizeForSystemPrompt(brief)}`,
            },
          ],
          maxOutputTokens: 2_000,
          abortSignal,
        });
        turn.addUsage(result.usage, { model: PARTNER_MODEL_ID });
        card = result.object;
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
  execute: async (input) =>
    computeUnitEconomics({
      modelId: input.modelId,
      actionsPerUserMonth: input.actionsPerUserMonth,
      inputTokensPerAction: input.inputTokensPerAction,
      outputTokensPerAction: input.outputTokensPerAction,
      pricePerSeatMicros: Math.round(input.pricePerSeatUsd * 1_000_000),
    }),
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

/**
 * Grounded search on the same cheap model, one call per use, and only
 * while today's search allowance lasts. Its tokens settle with the turn.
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
      try {
        const result = await generateText({
          model: google(PARTNER_PROVIDER_MODEL),
          tools: { google_search: google.tools.googleSearch({}) },
          prompt: query,
          maxOutputTokens: 500,
          abortSignal,
        });
        turn.addUsage(result.totalUsage, { model: PARTNER_MODEL_ID });
        const sources = result.sources
          .filter((source) => source.sourceType === "url")
          .slice(0, 6)
          .map((source, i) => ({
            index: i + 1,
            url: source.url,
            domain: source.title,
          }));
        return { answer: result.text, sources };
      } catch (error) {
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
