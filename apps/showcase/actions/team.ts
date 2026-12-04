"use server";

/**
 * Team settings server actions — thin transport over the bound team
 * service (`@/lib/team`): parse input with the schemas from
 * `@intelligo-dev/auth`, call the service, map any `TeamServiceError` to a
 * friendly message, and revalidate the page. No business rules here —
 * those live in the service.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";

import {
  inviteMemberSchema,
  isAuthGuardError,
  isTeamServiceError,
  updateRoleSchema,
  type InviteMemberInput,
  type UpdateRoleInput,
} from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";

import { team } from "@/lib/team";

export type TeamActionResult<T = undefined> = ActionResult<T>;

type Translator = Awaited<ReturnType<typeof getTranslations<"team-settings">>>;

const log = createLogger("team-settings");

function friendlyMessage(
  t: Translator,
  limit: number | undefined
): Partial<Record<string, string>> {
  return {
    member_limit_reached:
      limit === undefined
        ? t("errors.memberLimitReached")
        : t("errors.memberLimitReachedCount", { limit }),
    already_invited: t("errors.alreadyInvited"),
    already_member: t("errors.alreadyMember"),
    invitation_not_found: t("errors.invitationNotFound"),
    sole_owner: t("errors.soleOwner"),
    last_workspace: t("errors.lastWorkspace"),
    forbidden: t("errors.forbidden"),
    invalid_input: t("errors.invalidInput"),
    accept_verification_failed: t("errors.acceptVerificationFailed"),
    rate_limited: t("errors.rateLimited"),
    provider_error: t("errors.providerError"),
  };
}

function friendlyError(error: unknown, t: Translator): string {
  // Unknown errors deliberately map to the generic key — a raw
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  if (isTeamServiceError(error)) {
    return (
      friendlyMessage(t, error.meta?.limit)[error.code] ??
      t("errors.somethingWentWrong")
    );
  }
  // Not one of the service's own refusals, nor the guard's: a bug, or
  // something down.
  if (!isAuthGuardError(error)) {
    log.error("A team action failed", { error });
  }
  return t("errors.somethingWentWrong");
}

export async function inviteMember(
  input: InviteMemberInput
): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  const parsed = inviteMemberSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? t("errors.invalidInput"),
    };
  }

  try {
    await team.inviteMember(parsed.data);
    revalidatePath("/settings/team");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function cancelInvitation(
  invitationId: string
): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  try {
    await team.cancelInvitation(invitationId);
    revalidatePath("/settings/team");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function removeMember(
  memberId: string
): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  try {
    await team.removeMember(memberId);
    revalidatePath("/settings/team");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function updateMemberRole(
  input: UpdateRoleInput
): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  const parsed = updateRoleSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? t("errors.invalidInput"),
    };
  }

  try {
    await team.updateMemberRole(parsed.data);
    revalidatePath("/settings/team");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function transferOwnership(
  memberId: string
): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  if (typeof memberId !== "string" || memberId.length === 0) {
    return { success: false, error: t("errors.invalidInput") };
  }

  try {
    await team.transferOwnership(memberId);
    revalidatePath("/settings/team");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function leaveWorkspace(): Promise<TeamActionResult> {
  const t = await getTranslations("team-settings");
  try {
    await team.leaveWorkspace();
    // The active workspace changed, and every layout reads it.
    revalidatePath("/", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}
