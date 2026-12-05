import type { IdeaCard } from "./card";

/**
 * The card a new workspace starts with, so the board, the detail page and
 * the economics are something to look at before the first conversation.
 * Its claims are marked as assumptions: it is an example, not research.
 */
export const SAMPLE_CARD: IdeaCard = {
  title: "Example: pre-authorization letters for small dental clinics",
  oneLiner:
    "An assistant that turns a treatment plan into an insurer-ready pre-authorization letter, for clinics with 1–5 dentists.",
  problem: {
    statement:
      "Office managers at small clinics write pre-authorization letters by hand, about 30 minutes each, and a weak letter delays treatment and payment.",
    evidence: [
      {
        claim: "A letter takes about 30 minutes to write by hand.",
        isAssumption: true,
      },
      {
        claim:
          "Denied or delayed pre-authorizations postpone treatment revenue.",
        isAssumption: true,
      },
    ],
  },
  icp: {
    segment: "Independent dental clinics with 1–5 dentists",
    size: "Unknown — count clinics in one region first",
    whereTheyAre:
      "Office-manager forums, state dental associations, practice-management software communities",
  },
  competitors: [],
  wedge:
    "Built by a former office manager: payer-specific templates for the ten most common procedures, and nothing else.",
  mvpScope: {
    in: [
      "Paste a treatment plan, get a letter",
      "Payer templates for the top procedures",
      "Per-clinic usage billing",
    ],
    out: ["Practice-management integrations", "Claims submission"],
  },
  pricing: {
    model: "Per clinic seat, usage included",
    tiers: [
      { name: "Clinic", priceMicros: 49_000_000 },
      { name: "Group", priceMicros: 129_000_000 },
    ],
  },
  usage: {
    actionsPerUserMonth: 60,
    inputTokensPerAction: 3_000,
    outputTokensPerAction: 900,
  },
  risks: [
    "Health data: needs a privacy review before touching real patient records",
    "Practice-management vendors may bundle the same feature",
  ],
  assumptions: [
    "Office managers would pay to stop writing these by hand",
    "A clinic sends enough letters a month to feel the pain",
  ],
  verdict: "pivot",
  score: 55,
};
