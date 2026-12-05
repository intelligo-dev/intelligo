import "server-only";

import { db } from "@intelligo-dev/core/db";
import { userProfileSnapshots } from "@intelligo-dev/core/db/schema";
import { saveProfileSnapshot } from "@intelligo-dev/core/identity";
import { sanitizeForSystemPrompt } from "@intelligo-dev/core/prompt";
import { and, eq } from "drizzle-orm";

/**
 * What the founder told onboarding, kept as their profile snapshot so the
 * partner can open with it instead of asking again.
 */

export const FOUNDER_STAGES = ["hunting", "one_idea", "building"] as const;
export const FOUNDER_EDGES = [
  "developer",
  "domain_expert",
  "designer",
  "marketer",
] as const;

const STAGE_TEXT: Record<(typeof FOUNDER_STAGES)[number], string> = {
  hunting: "is still looking for an idea",
  one_idea: "has one idea they want to pressure-test",
  building: "is already building something",
};

const EDGE_TEXT: Record<(typeof FOUNDER_EDGES)[number], string> = {
  developer: "is a developer",
  domain_expert: "has worked inside the industry they are building for",
  designer: "is a designer",
  marketer: "is a marketer or has an audience",
};

type Actor = { workspaceId: string; userId: string };

export function describeFounder(
  answers: Record<string, string>
): string | null {
  const parts = [
    STAGE_TEXT[answers.stage as keyof typeof STAGE_TEXT],
    EDGE_TEXT[answers.edge as keyof typeof EDGE_TEXT],
  ].filter(Boolean);
  const industry = answers.industry?.trim().slice(0, 120);
  if (industry) parts.push(`knows ${industry}`);
  return parts.length > 0 ? `The founder ${parts.join(", ")}.` : null;
}

export async function saveFounderProfile(
  actor: Actor,
  answers: Record<string, string>
): Promise<void> {
  const summary = describeFounder(answers);
  if (!summary) return;
  await saveProfileSnapshot(actor, {
    summary,
    factsDigest: "",
    actorKind: "user",
    actorId: actor.userId,
    triggerReason: "manual",
    reason: "onboarding answers",
  });
}

/** The founder's profile, ready to append to the partner's prompt. */
export async function founderContext(actor: Actor): Promise<string> {
  const [snapshot] = await db
    .select({ summary: userProfileSnapshots.summary })
    .from(userProfileSnapshots)
    .where(
      and(
        eq(userProfileSnapshots.userId, actor.userId),
        eq(userProfileSnapshots.workspaceId, actor.workspaceId)
      )
    );
  if (!snapshot?.summary) return "";
  return `\n\nAbout this founder (from their onboarding answers): ${sanitizeForSystemPrompt(snapshot.summary)} Use it; do not ask again what it already answers.`;
}
