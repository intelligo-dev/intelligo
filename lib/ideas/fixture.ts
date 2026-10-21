import type { IdeaCard } from "./card";

/**
 * The card the stub model "writes": deterministic, so a run with no API
 * key exercises the same path — quota, version, canvas, board — as a real
 * one. Every claim is marked as an assumption, because nothing backs it.
 */
export function fixtureCard(brief: string): IdeaCard {
  const subject = brief
    .replace(/\b(write|the|card|it|up|validate|please)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const title = subject ? subject[0]!.toUpperCase() + subject.slice(1) : "Untitled idea";
  return {
    title,
    oneLiner: `An AI assistant for ${subject || "a niche you know well"}.`,
    problem: {
      statement:
        "Practitioners lose hours a week to work an assistant could draft for them.",
      evidence: [
        { claim: "The work is repetitive and text-heavy.", isAssumption: true },
      ],
    },
    icp: {
      segment: "Owner-operated businesses with 1–10 staff",
      size: "Unknown — size it before building",
      whereTheyAre: "Industry forums and local associations",
    },
    competitors: [],
    wedge: "Start with the single most hated weekly task and do it end to end.",
    mvpScope: {
      in: ["Sign-up and a workspace", "One agent that does the task", "Usage-based billing"],
      out: ["Integrations", "Mobile app"],
    },
    pricing: {
      model: "Per seat, with metered AI usage",
      tiers: [
        { name: "Starter", priceMicros: 19_000_000 },
        { name: "Team", priceMicros: 49_000_000 },
      ],
    },
    usage: {
      actionsPerUserMonth: 200,
      inputTokensPerAction: 3_000,
      outputTokensPerAction: 600,
    },
    risks: ["Willingness to pay is untested"],
    assumptions: ["Five customers would pay for this today"],
    verdict: "pivot",
    score: 50,
  };
}
