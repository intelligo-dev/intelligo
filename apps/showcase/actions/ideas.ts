"use server";

/**
 * Idea board actions: parse → resolve the caller → service → map a typed
 * error to a message → revalidate. Members read and move ideas; sharing
 * and deleting are an owner's or admin's.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import {
  AuthGuardError,
  requirePlatformAdmin,
  requireRole,
  requireWorkspace,
} from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";

import {
  IDEA_STAGES,
  IDEA_VISIBILITIES,
  REPORT_REASONS,
} from "@/lib/ideas/service-types";
import {
  deleteIdea as deleteIdeaService,
  IdeaServiceError,
  moderateIdea as moderateIdeaService,
  reportIdea as reportIdeaService,
  searchIdeas as searchIdeasService,
  setStage,
  setVisibility,
  type Idea,
} from "@/lib/ideas/service";

async function failure(
  error: unknown
): Promise<{ success: false; error: string }> {
  const t = await getTranslations("ideas");
  if (error instanceof IdeaServiceError && error.code === "not_found") {
    return { success: false, error: t("errors.notFound") };
  }
  if (error instanceof IdeaServiceError && error.code === "rate_limited") {
    return { success: false, error: t("errors.rateLimited") };
  }
  if (error instanceof AuthGuardError && error.code === "forbidden") {
    return { success: false, error: t("errors.forbidden") };
  }
  if (error instanceof z.ZodError) {
    return { success: false, error: t("errors.invalid") };
  }
  return { success: false, error: t("errors.generic") };
}

const id = z.string().min(1).max(64);

export async function changeStage(
  ideaId: string,
  stage: string
): Promise<ActionResult<Pick<Idea, "id" | "stage">>> {
  try {
    const input = z
      .object({ ideaId: id, stage: z.enum(IDEA_STAGES) })
      .parse({ ideaId, stage });
    const { workspace, user } = await requireWorkspace();
    const idea = await setStage(
      { workspaceId: workspace.id, userId: user.id },
      input.ideaId,
      input.stage
    );
    revalidatePath("/[locale]/ideas", "layout");
    return { success: true, data: { id: idea.id, stage: idea.stage } };
  } catch (error) {
    return failure(error);
  }
}

export async function changeVisibility(
  ideaId: string,
  visibility: string
): Promise<ActionResult<Pick<Idea, "id" | "visibility" | "shareToken">>> {
  try {
    const input = z
      .object({ ideaId: id, visibility: z.enum(IDEA_VISIBILITIES) })
      .parse({ ideaId, visibility });
    const { workspace, user } = await requireRole(["owner", "admin"]);
    const idea = await setVisibility(
      { workspaceId: workspace.id, userId: user.id },
      input.ideaId,
      input.visibility
    );
    revalidatePath("/[locale]/ideas", "layout");
    return {
      success: true,
      data: {
        id: idea.id,
        visibility: idea.visibility,
        shareToken: idea.shareToken,
      },
    };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteIdea(ideaId: string): Promise<ActionResult> {
  try {
    const input = id.parse(ideaId);
    const { workspace, user } = await requireRole(["owner", "admin"]);
    await deleteIdeaService(
      { workspaceId: workspace.id, userId: user.id },
      input
    );
    revalidatePath("/[locale]/ideas", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

/** Moves several ideas at once; every one is checked against the workspace. */
export async function changeStageMany(
  ideaIds: string[],
  stage: string
): Promise<ActionResult<{ moved: number }>> {
  try {
    const input = z
      .object({ ids: z.array(id).min(1).max(100), stage: z.enum(IDEA_STAGES) })
      .parse({ ids: ideaIds, stage });
    const { workspace, user } = await requireWorkspace();
    const actor = { workspaceId: workspace.id, userId: user.id };
    let moved = 0;
    for (const ideaId of input.ids) {
      await setStage(actor, ideaId, input.stage).then(
        () => (moved += 1),
        (error: unknown) => {
          if (!(error instanceof IdeaServiceError)) throw error;
        }
      );
    }
    revalidatePath("/[locale]/ideas", "layout");
    return { success: true, data: { moved } };
  } catch (error) {
    return failure(error);
  }
}

/** The `@` picker in the composer. */
export async function findIdeas(
  query: string
): Promise<{ id: string; title: string; stage: string }[]> {
  const text = z.string().max(120).catch("").parse(query);
  const { workspace } = await requireWorkspace();
  const rows = await searchIdeasService(workspace.id, text);
  return rows.map(({ id: ideaId, title, stage }) => ({
    id: ideaId,
    title,
    stage,
  }));
}

export async function reportIdea(
  token: string,
  reason: string,
  note: string
): Promise<ActionResult> {
  try {
    const input = z
      .object({
        token: z.string().min(1).max(64),
        reason: z.enum(REPORT_REASONS),
        note: z.string().max(500),
      })
      .parse({ token, reason, note });
    const reporter = await requireWorkspace().catch(() => null);
    await reportIdeaService(input.token, {
      reason: input.reason,
      note: input.note,
      reporterId: reporter?.user.id ?? null,
    });
    return { success: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function moderateIdea(
  ideaId: string,
  action: string
): Promise<ActionResult> {
  try {
    const input = z
      .object({
        ideaId: id,
        action: z.enum(["hide", "unhide", "feature", "unfeature"]),
      })
      .parse({ ideaId, action });
    const admin = await requirePlatformAdmin();
    await moderateIdeaService(admin.user.id, input.ideaId, input.action);
    revalidatePath("/[locale]", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}
