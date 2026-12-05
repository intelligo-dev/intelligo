"use server";

import { requireWorkspace } from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";
import { z } from "zod";

import {
  FOUNDER_EDGES,
  FOUNDER_STAGES,
  saveFounderProfile,
} from "@/lib/agents/founder-profile";

const Answers = z.object({
  stage: z.enum(FOUNDER_STAGES).optional(),
  edge: z.enum(FOUNDER_EDGES).optional(),
  industry: z.string().max(120).optional(),
});

/** Onboarding's founder answers, saved as the partner's context. */
export async function saveFounderAnswers(
  answers: Record<string, string>
): Promise<ActionResult> {
  const parsed = Answers.safeParse(answers);
  if (!parsed.success) return { success: false, error: "invalid" };
  const { workspace, user } = await requireWorkspace();
  await saveFounderProfile(
    { workspaceId: workspace.id, userId: user.id },
    Object.fromEntries(
      Object.entries(parsed.data).filter(([, v]) => v !== undefined)
    ) as Record<string, string>
  );
  return { success: true, data: undefined };
}
