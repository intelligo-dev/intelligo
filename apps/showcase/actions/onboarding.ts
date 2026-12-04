"use server";

/**
 * Onboarding actions over the service in `@/lib/onboarding`: call it, map
 * an `OnboardingServiceError` to a translated message, revalidate. The
 * page reads state from the service directly.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";

const log = createLogger("onboarding");

import {
  isAuthGuardError,
  isOnboardingServiceError,
} from "@intelligo-dev/auth";
import type { ActionResult } from "@intelligo-dev/next";

import { profile } from "@/lib/onboarding-profile";
import { onboarding } from "@/lib/onboarding";
import {
  onboardingConfig,
  type OnboardingAnswers,
} from "@/lib/onboarding-steps";

export type OnboardingActionResult<T = undefined> = ActionResult<T>;

async function friendlyError(error: unknown): Promise<string> {
  if (isOnboardingServiceError(error)) {
    if (error.code === "invalid_input") return error.message;
    const t = await getTranslations("onboarding");
    if (error.code === "forbidden") return t("errors.forbidden");
    return t("errors.unexpected");
  }
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  // A caller the guard refused is not a fault.
  if (!isAuthGuardError(error)) {
    log.error("An onboarding action failed", { error });
  }
  const t = await getTranslations("onboarding");
  return t("errors.generic");
}

/**
 * Leaves the step `from` for `to`. Going forward (`answers` given), it
 * first runs `onStepSubmit` from `lib/onboarding-steps.ts` with `from`
 * and its answers; going back submits nothing. `to` null is the
 * completion screen, which persists no step id, so the caller resumes
 * at `from`.
 */
export async function advanceStep(input: {
  from: string;
  to: string | null;
  answers?: OnboardingAnswers;
}): Promise<OnboardingActionResult> {
  const move = parseMove(input);
  if (!move) {
    const t = await getTranslations("onboarding");
    return { success: false, error: t("errors.generic") };
  }
  try {
    if (move.answers && onboardingConfig.onStepSubmit) {
      // Resolves the caller first, so a signed-out request never reaches
      // the consumer's callback.
      await onboarding.getState();
      await onboardingConfig.onStepSubmit(move.from, move.answers);
    }
    await onboarding.setStep(move.to ?? move.from);
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: await friendlyError(error) };
  }
}

type Move = { from: string; to: string | null; answers?: OnboardingAnswers };

/**
 * The step ids and answers `advanceStep` reads, or null: `answers` is a
 * plain object of strings, the shape `onStepSubmit` is typed to receive.
 */
function parseMove(value: unknown): Move | null {
  if (typeof value !== "object" || value === null) return null;
  const { from, to, answers } = value as Record<string, unknown>;
  if (typeof from !== "string") return null;
  if (to !== null && typeof to !== "string") return null;
  if (answers === undefined) return { from, to };
  if (typeof answers !== "object" || answers === null) return null;
  if (Array.isArray(answers)) return null;
  const entries = Object.entries(answers);
  if (entries.some(([, answer]) => typeof answer !== "string")) return null;
  return {
    from,
    to,
    answers: Object.fromEntries(entries) as OnboardingAnswers,
  };
}

export async function completeOnboarding(): Promise<OnboardingActionResult> {
  try {
    await onboarding.complete();
    revalidatePath("/");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: await friendlyError(error) };
  }
}

export async function skipOnboarding(): Promise<OnboardingActionResult> {
  try {
    await onboarding.skip();
    revalidatePath("/");
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: await friendlyError(error) };
  }
}

/**
 * Saves a display name typed into the wizard.
 *
 * A server action because `lib/onboarding-steps.ts` is also imported by
 * the client wizard, and calling a server-only service from there would
 * pull `next/headers` into the client bundle. Any persistence you add in
 * `onStepSubmit` should take the same shape.
 */
export async function saveDisplayName(
  name: string
): Promise<OnboardingActionResult> {
  const trimmed = name.trim();
  // The service validates length; anything shorter is the wizard's own
  // required-field problem, not a reason to fail the step.
  if (trimmed.length < 2) return { success: true, data: undefined };

  try {
    await profile.updateProfile({ name: trimmed });
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: await friendlyError(error) };
  }
}
