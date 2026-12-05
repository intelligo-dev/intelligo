import type { IdeaCard } from "./card";

/** What a reader outside the workspace sees of an idea: no ids, no people. */
export type PublicCard = {
  token: string;
  title: string;
  oneLiner: string;
  verdict: IdeaCard["verdict"];
  score: number;
  segment: string;
  wedge: string;
  competitors: string[];
  mvp: string[];
  risks: string[];
  costMicros: number;
};

export function toPublicCard(idea: {
  shareToken: string | null;
  card: IdeaCard;
  providerCostMicros: number;
}): PublicCard | null {
  if (!idea.shareToken) return null;
  const { card } = idea;
  return {
    token: idea.shareToken,
    title: card.title,
    oneLiner: card.oneLiner,
    verdict: card.verdict,
    score: card.score,
    segment: card.icp.segment,
    wedge: card.wedge,
    competitors: card.competitors.map((c) => c.name),
    mvp: card.mvpScope.in,
    risks: card.risks,
    costMicros: idea.providerCostMicros,
  };
}
