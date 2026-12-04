"use server";

/**
 * Security settings server actions: a thin transport over the bound
 * account security service (`@/lib/account-security`). The service
 * authorizes each call and looks a session up among the caller's own;
 * nothing here decides who may end what.
 *
 * Changing the password is not an action: the form calls Better-Auth's
 * endpoint, which limits attempts and replaces the session's cookie.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { isAuthGuardError, isProfileServiceError } from "@intelligo-dev/auth";
import { createLogger } from "@intelligo-dev/core/logger";
import type { ActionResult } from "@intelligo-dev/next";

import { accountSecurity } from "@/lib/account-security";

const log = createLogger("security-settings");

type Translator = Awaited<
  ReturnType<typeof getTranslations<"security-settings">>
>;

function friendlyError(error: unknown, t: Translator): string {
  if (isProfileServiceError(error)) {
    const messages: Partial<Record<string, string>> = {
      forbidden: t("errors.forbidden"),
      session_not_found: t("errors.sessionNotFound"),
      invalid_input: t("errors.currentSession"),
      provider_error: t("errors.somethingWentWrong"),
    };
    return messages[error.code] ?? t("errors.somethingWentWrong");
  }
  // A caller the guard refused is not a fault.
  if (!isAuthGuardError(error)) {
    log.error("A security action failed", { error });
  }
  return t("errors.somethingWentWrong");
}

/** Ends one of the caller's other sessions. */
export async function revokeSession(sessionId: string): Promise<ActionResult> {
  const t = await getTranslations("security-settings");
  if (typeof sessionId !== "string" || sessionId.length > 200) {
    return { success: false, error: t("errors.sessionNotFound") };
  }
  try {
    await accountSecurity.revokeSession(sessionId);
    revalidatePath("/settings/security");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/** Ends every session of the caller's but the one this is called from. */
export async function revokeOtherSessions(): Promise<ActionResult> {
  const t = await getTranslations("security-settings");
  try {
    await accountSecurity.revokeOtherSessions();
    revalidatePath("/settings/security");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}
