"use server";

/**
 * Workspace settings server actions — thin transport over the bound
 * workspace service (`@/lib/workspace`): parse input with the schemas
 * from `@intelligo-dev/auth`, call the service, map any
 * `WorkspaceServiceError` to a friendly message, and revalidate the
 * page. No business rules here — those live in the service.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";

import { unshareConversation } from "@intelligo-dev/core/conversations";

import {
  isAuthGuardError,
  isWorkspaceServiceError,
  requireRole,
  updateWorkspaceSchema,
  type UpdateWorkspaceInput,
} from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";

import { workspace } from "@/lib/workspace";

export type WorkspaceActionResult<T = undefined> = ActionResult<T>;

type Translator = Awaited<
  ReturnType<typeof getTranslations<"workspace-settings">>
>;

const log = createLogger("workspace-settings");

function friendlyMessage(t: Translator): Partial<Record<string, string>> {
  return {
    forbidden: t("errors.forbidden"),
    invalid_input: t("errors.invalidInput"),
    not_found: t("errors.notFound"),
    workspace_limit_reached: t("errors.workspaceLimitReached"),
    last_workspace: t("errors.lastWorkspace"),
    provider_error: t("errors.providerError"),
  };
}

function friendlyError(error: unknown, t: Translator): string {
  // Unknown errors deliberately map to the generic key — a raw
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  if (isWorkspaceServiceError(error)) {
    return friendlyMessage(t)[error.code] ?? t("errors.somethingWentWrong");
  }
  // Not one of the service's own refusals, nor the guard's: a bug, or
  // something down.
  if (!isAuthGuardError(error)) {
    log.error("A workspace action failed", { error });
  }
  return t("errors.somethingWentWrong");
}

export async function updateWorkspace(
  input: UpdateWorkspaceInput
): Promise<WorkspaceActionResult> {
  const t = await getTranslations("workspace-settings");
  const parsed = updateWorkspaceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? t("errors.invalidInput"),
    };
  }

  try {
    await workspace.updateWorkspace(parsed.data);
    revalidatePath("/settings/workspace");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/**
 * Takes back the share link of one of the workspace's conversations,
 * whoever in it shared it. The owner's: they answer for what leaves the
 * workspace. An id that is not a shared conversation of this workspace
 * is answered as not found.
 */
export async function revokeSharedConversation(
  conversationId: string
): Promise<WorkspaceActionResult> {
  const t = await getTranslations("workspace-settings");
  try {
    const { workspace: active } = await requireRole(["owner"]);
    if (typeof conversationId !== "string" || conversationId.length > 200) {
      return { success: false, error: t("shared.errors.notFound") };
    }
    if (!(await unshareConversation(active.id, conversationId))) {
      return { success: false, error: t("shared.errors.notFound") };
    }
    revalidatePath("/settings/workspace");
    return { success: true, data: undefined };
  } catch (error) {
    if (isAuthGuardError(error)) {
      return { success: false, error: t("errors.forbidden") };
    }
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function deleteWorkspace(): Promise<WorkspaceActionResult> {
  const t = await getTranslations("workspace-settings");
  try {
    await workspace.deleteWorkspace();
    revalidatePath("/", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}
