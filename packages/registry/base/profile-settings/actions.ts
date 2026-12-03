"use server";

/**
 * Profile settings server actions — thin transport over the bound
 * profile service (`@/lib/profile`): parse input with the schema from
 * `@intelligo-dev/auth`, call the service, map any `ProfileServiceError` to
 * a friendly message, and revalidate. No business rules here — those
 * live in the service.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";

const log = createLogger("profile-settings");

import {
  isAuthGuardError,
  isProfileServiceError,
  updateProfileSchema,
  type UpdateProfileInput,
} from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";

import { routing } from "@/i18n/routing";
import { profile } from "@/lib/profile";

export type ProfileActionResult<T = undefined> = ActionResult<T>;

type Translator = Awaited<
  ReturnType<typeof getTranslations<"profile-settings">>
>;

function friendlyMessage(
  t: Translator,
  workspaces: string[]
): Partial<Record<string, string>> {
  return {
    forbidden: t("errors.forbidden"),
    provider_error: t("errors.providerError"),
    reauthentication_required: t("errors.reauthenticationRequired"),
    sole_owner: t("errors.soleOwner", {
      workspaces: workspaces.join(", "),
      count: workspaces.length,
    }),
  };
}

function friendlyError(error: unknown, t: Translator): string {
  if (isProfileServiceError(error)) {
    const workspaces = Array.isArray(error.meta?.workspaces)
      ? error.meta.workspaces.map(String)
      : [];
    return friendlyMessage(t, workspaces)[error.code] ?? error.message;
  }
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  // A caller the guard refused is not a fault.
  if (!isAuthGuardError(error)) {
    log.error("A profile action failed", { error });
  }
  return t("errors.somethingWentWrong");
}

export async function updateProfile(
  input: UpdateProfileInput
): Promise<ProfileActionResult> {
  const t = await getTranslations("profile-settings");
  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? t("errors.invalidInput"),
    };
  }

  try {
    await profile.updateProfile(parsed.data);
    revalidatePath("/settings/profile");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/**
 * Record the caller's preferred language — one of the locales the app
 * routes (`i18n/routing.ts`). An onboarding step or a settings control
 * calls it; switching the page's locale is the language switcher's job.
 */
export async function updatePreferredLanguage(
  locale: string
): Promise<ProfileActionResult> {
  const t = await getTranslations("profile-settings");
  if (!(routing.locales as readonly string[]).includes(locale)) {
    return { success: false, error: t("errors.invalidInput") };
  }

  try {
    await profile.setPreferredLanguage(locale);
    revalidatePath("/", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

export async function deleteAccount(): Promise<ProfileActionResult> {
  const t = await getTranslations("profile-settings");
  try {
    await profile.deleteAccount();
    revalidatePath("/", "layout");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}
