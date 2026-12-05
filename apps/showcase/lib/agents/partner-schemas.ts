import type { ModelMessage } from "ai";
import { z } from "zod";

import { CAPABILITIES } from "@/lib/ideas/build-map";
import { PARTNER_MODEL_ID } from "@/lib/models";

/**
 * The partner's tools as the model sees them: name, description, input.
 *
 * One definition for both runtimes — the AI SDK tools in
 * `lib/agents/partner.ts` and the eve tools in `agent/tools/` — and for
 * the app's tool route, which validates what eve sends with the same
 * schema. Imported by the eve agent, so nothing here may be server-only.
 */

export const PARTNER_TOOLS = {
  writeIdeaCard: {
    description:
      "Write (or rewrite) the idea card from this conversation and save it to the founder's Ideas board. Only when the founder asks for the card. Pass ideaId to revise an existing card.",
    inputSchema: z.object({
      brief: z
        .string()
        .min(1)
        .max(2000)
        .describe("What the card should capture, in a few sentences"),
      ideaId: z.string().max(64).optional(),
    }),
  },
  computeUnitEconomics: {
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
  },
  mapToIntelligo: {
    description:
      "Map the idea onto Intelligo: the registry pages to install, the config seams to edit, what the founder writes themselves, and the commands to start.",
    inputSchema: z.object({
      appName: z.string().min(1).max(60),
      capabilities: z.array(z.enum(CAPABILITIES)).min(1),
    }),
  },
  searchIdeas: {
    description:
      "Find the founder's saved ideas by title (an @mention names one). Returns ids for readIdea.",
    inputSchema: z.object({ query: z.string().max(120) }),
  },
  readIdea: {
    description: "Read one saved idea card in full, to compare or revise it.",
    inputSchema: z.object({ ideaId: z.string().min(1).max(64) }),
  },
  webSearch: {
    description:
      "Search the web for competitors, prices or market facts. Returns an answer and numbered sources; cite as [n].",
    inputSchema: z.object({ query: z.string().min(1).max(300) }),
  },
} as const;

export type PartnerToolName = keyof typeof PARTNER_TOOLS;

export const isPartnerToolName = (name: string): name is PartnerToolName =>
  Object.hasOwn(PARTNER_TOOLS, name);

/**
 * What a tool's output carries for the app and not for the model: `tokens`
 * a tool spent on its own model call (billed to the turn) and the card's
 * `markdown` (drawn in the canvas).
 */
export const APP_ONLY_FIELDS = ["tokens", "markdown"] as const;

/** The conversation's words, without tool calls or their payloads. */
export function transcript(messages: readonly ModelMessage[]): string {
  return messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const text =
        typeof m.content === "string"
          ? m.content
          : m.content
              .map((part) => (part.type === "text" ? part.text : ""))
              .join("");
      return text.trim()
        ? `${m.role === "user" ? "Founder" : "Partner"}: ${text.trim()}`
        : "";
    })
    .filter(Boolean)
    .join("\n")
    .slice(-12_000);
}

/** A tool's output as the model should see it. */
export function forModel(output: unknown): unknown {
  if (typeof output !== "object" || output === null || Array.isArray(output)) {
    return output;
  }
  const rest: Record<string, unknown> = { ...output };
  for (const field of APP_ONLY_FIELDS) delete rest[field];
  return rest;
}
