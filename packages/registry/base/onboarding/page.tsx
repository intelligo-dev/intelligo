/**
 * Renders the wizard at the caller's persisted step. A caller who has
 * completed onboarding is redirected to the completion screen's target;
 * one without a session, to `/login`.
 *
 * `?next=` is where the caller was going when the shell sent them here.
 * When it is a path on this site the wizard ends there instead of at
 * the completion screen's own target.
 */

// Session reads make this page inherently per-request; declaring it
// dynamic keeps `next build` from attempting a static prerender.
export const dynamic = "force-dynamic";

import { getLocale } from "next-intl/server";
import { getAuthSession } from "@intelligo-dev/auth";
import { safeReturnPath, withNext } from "@intelligo-dev/auth/edge";
import { redirect } from "@/i18n/navigation";
import { onboarding } from "@/lib/onboarding";
import { onboardingConfig } from "@/lib/onboarding-steps";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const raw = (await searchParams).next;
  const next = safeReturnPath(Array.isArray(raw) ? raw[0] : raw);

  // Outside `(app)`, so the shell's session check does not cover it.
  const session = await getAuthSession();
  if (!session) {
    redirect({ href: withNext("/login", next), locale: await getLocale() });
  }

  const state = await onboarding.getState();

  if (state.completed) {
    redirect({
      href: next ?? onboardingConfig.complete.ctaHref,
      locale: await getLocale(),
    });
  }

  return (
    <OnboardingWizard
      initialStepId={state.currentStep}
      completeHref={next ?? undefined}
      // The name given at sign-up: a step that asks for it starts filled.
      initialAnswers={
        session?.user.name ? { displayName: session.user.name } : undefined
      }
    />
  );
}
