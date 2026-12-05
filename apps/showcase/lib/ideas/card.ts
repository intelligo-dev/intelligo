import { z } from "zod";

/**
 * An idea card: what the partner agent writes, what a version stores and
 * what a public card shows. Money is micros of a USD amount, never a float.
 */

export const VERDICTS = ["go", "pivot", "kill"] as const;
export type Verdict = (typeof VERDICTS)[number];

const evidence = z.object({
  claim: z.string().min(1).max(400),
  sourceUrl: z.string().url().optional(),
  /** True when nothing backs the claim yet: it is something to test. */
  isAssumption: z.boolean(),
});

export const IdeaCardSchema = z.object({
  title: z.string().min(1).max(120),
  oneLiner: z.string().min(1).max(240),
  problem: z.object({
    statement: z.string().min(1).max(800),
    evidence: z.array(evidence).max(8),
  }),
  icp: z.object({
    segment: z.string().min(1).max(200),
    size: z.string().max(200),
    whereTheyAre: z.string().max(400),
  }),
  competitors: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        url: z.string().url().optional(),
        price: z.string().max(120),
        weakness: z.string().max(400),
      })
    )
    .max(8),
  wedge: z.string().min(1).max(600),
  mvpScope: z.object({
    in: z.array(z.string().max(200)).max(8),
    out: z.array(z.string().max(200)).max(8),
  }),
  pricing: z.object({
    model: z.string().max(200),
    tiers: z
      .array(
        z.object({
          name: z.string().min(1).max(60),
          /** Monthly price per seat, USD micros. */
          priceMicros: z.number().int().nonnegative(),
        })
      )
      .max(4),
  }),
  usage: z.object({
    /** AI actions one active customer runs in a month. */
    actionsPerUserMonth: z.number().int().nonnegative().max(100_000),
    inputTokensPerAction: z.number().int().nonnegative().max(200_000),
    outputTokensPerAction: z.number().int().nonnegative().max(50_000),
  }),
  risks: z.array(z.string().max(300)).max(8),
  assumptions: z.array(z.string().max(300)).max(10),
  verdict: z.enum(VERDICTS),
  score: z.number().int().min(0).max(100),
});

export type IdeaCard = z.infer<typeof IdeaCardSchema>;

const usd = (micros: number) =>
  `$${(micros / 1_000_000).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const list = (items: readonly string[]) =>
  items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : "- —";

/**
 * The card as markdown, field order fixed: two versions of one card diff
 * line by line, and the export is the same text the artifact holds.
 */
export function cardToMarkdown(card: IdeaCard): string {
  const evidenceLines = card.problem.evidence.map((e) => {
    const tag = e.isAssumption ? " _(assumption)_" : "";
    const source = e.sourceUrl ? ` ([source](${e.sourceUrl}))` : "";
    return `- ${e.claim}${tag}${source}`;
  });
  const competitorRows = card.competitors.map(
    (c) =>
      `| ${c.url ? `[${c.name}](${c.url})` : c.name} | ${c.price || "—"} | ${c.weakness || "—"} |`
  );
  return [
    `# ${card.title}`,
    "",
    `> ${card.oneLiner}`,
    "",
    `**Verdict:** ${card.verdict} · **Score:** ${card.score}/100`,
    "",
    "## Problem",
    "",
    card.problem.statement,
    "",
    evidenceLines.length > 0 ? evidenceLines.join("\n") : "- —",
    "",
    "## Customer",
    "",
    `- **Segment:** ${card.icp.segment}`,
    `- **Size:** ${card.icp.size || "—"}`,
    `- **Where they are:** ${card.icp.whereTheyAre || "—"}`,
    "",
    "## Competitors",
    "",
    "| Name | Price | Weakness |",
    "| --- | --- | --- |",
    ...(competitorRows.length > 0 ? competitorRows : ["| — | — | — |"]),
    "",
    "## Wedge",
    "",
    card.wedge,
    "",
    "## MVP",
    "",
    "**In**",
    "",
    list(card.mvpScope.in),
    "",
    "**Out**",
    "",
    list(card.mvpScope.out),
    "",
    "## Pricing",
    "",
    card.pricing.model,
    "",
    list(card.pricing.tiers.map((t) => `${t.name}: ${usd(t.priceMicros)}/mo`)),
    "",
    "## Usage per customer",
    "",
    `- ${card.usage.actionsPerUserMonth} AI actions a month`,
    `- ${card.usage.inputTokensPerAction} input / ${card.usage.outputTokensPerAction} output tokens per action`,
    "",
    "## Risks",
    "",
    list(card.risks),
    "",
    "## Assumptions to test",
    "",
    list(card.assumptions),
    "",
  ].join("\n");
}
