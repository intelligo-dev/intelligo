"use client";

/**
 * Runs the steps from `@/lib/onboarding-steps`: progress, back/next/skip
 * and the completion screen.
 *
 * It resumes at `initialStepId`, the persisted step. The completion
 * screen persists no step id, so a caller who leaves there resumes at
 * the last answered step. Focus moves to the card on every step change
 * so screen readers announce the new step.
 */

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "use-intl";
import { CheckCircle2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { useRouter } from "@showcase/i18n/navigation";
import { EASE_IN_OUT, EASE_OUT } from "@showcase/components/ui/ai-motion";
import { Button } from "@showcase/components/ui/button";
import {
  advanceStep,
  completeOnboarding,
  skipOnboarding,
} from "@showcase/actions/onboarding";
import {
  onboardingConfig,
  type OnboardingAnswers,
} from "@showcase/lib/onboarding-steps";
import { OnboardingStep } from "./onboarding-step";

interface OnboardingWizardProps {
  initialStepId: string | null;
  /**
   * Where finishing or skipping leads, in place of the completion
   * screen's `ctaHref`: the page the caller was going to.
   */
  completeHref?: string;
  /**
   * Answers the app already holds, by field id: the name given at
   * sign-up for a `displayName` field, so nobody is asked twice.
   */
  initialAnswers?: OnboardingAnswers;
}

export function OnboardingWizard({
  initialStepId,
  completeHref,
  initialAnswers,
}: OnboardingWizardProps) {
  const t = useTranslations("onboarding");
  // Namespace-less: completion-screen copy keys are fully qualified
  // (see `@/lib/onboarding-steps`).
  const tAny = useTranslations();
  const router = useRouter();
  const { steps, complete } = onboardingConfig;

  const initialIndex = initialStepId
    ? Math.max(
        steps.findIndex((step) => step.id === initialStepId),
        0
      )
    : 0;

  const [stepIndex, setStepIndex] = useState(initialIndex);
  // Which way the last move went: a step slides in from the side it
  // came from, and the one it replaces leaves the other way.
  const [direction, setDirection] = useState<1 | -1>(1);
  const reduced = useReducedMotion() ?? false;
  const [answers, setAnswers] = useState<OnboardingAnswers>(
    initialAnswers ?? {}
  );
  const [error, setError] = useState<string | null>(null);
  const [isSkipping, startSkip] = useTransition();
  const [isPending, startTransition] = useTransition();
  const cardRef = useRef<HTMLDivElement>(null);

  const isCompleteScreen = stepIndex >= steps.length;
  const currentStep = steps[stepIndex];
  const totalScreens = steps.length + 1; // + the completion screen
  const progressPosition = Math.min(stepIndex, steps.length);

  function focusCard() {
    cardRef.current?.focus();
  }

  function handleAnswerChange(fieldId: string, value: string) {
    setAnswers((prev) => ({ ...prev, [fieldId]: value }));
  }

  function handleNext() {
    if (!currentStep) return;
    setError(null);
    startTransition(async () => {
      const nextIndex = stepIndex + 1;
      // The step being left is submitted, the last one included; the
      // completion screen is not a step and persists no step id.
      const result = await advanceStep({
        from: currentStep.id,
        to: steps[nextIndex]?.id ?? null,
        answers,
      });
      if (!result.success) {
        setError(result.error);
        return;
      }
      setDirection(1);
      setStepIndex(nextIndex);
      focusCard();
    });
  }

  function handleBack() {
    if (stepIndex === 0) return;
    setError(null);
    startTransition(async () => {
      const prevIndex = stepIndex - 1;
      const prevStep = steps[prevIndex];
      if (prevStep) {
        const result = await advanceStep({
          from: currentStep?.id ?? prevStep.id,
          to: prevStep.id,
        });
        if (!result.success) {
          setError(result.error);
          return;
        }
      }
      setDirection(-1);
      setStepIndex(prevIndex);
      focusCard();
    });
  }

  function handleSkip() {
    setError(null);
    startSkip(async () => {
      const result = await skipOnboarding();
      if (!result.success) {
        setError(result.error);
        return;
      }
      router.push(completeHref ?? complete.ctaHref);
      router.refresh();
    });
  }

  function handleComplete() {
    setError(null);
    startTransition(async () => {
      const result = await completeOnboarding();
      if (!result.success) {
        setError(result.error);
        return;
      }
      router.push(completeHref ?? complete.ctaHref);
      router.refresh();
    });
  }

  return (
    <div className="w-full max-w-md">
      {/* The row keeps its height on the completion screen, where nothing
          is left to skip, so the card does not jump. */}
      <div className="mb-4 flex min-h-8 justify-end">
        {isCompleteScreen ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleSkip}
            disabled={isSkipping}
            className="text-muted-foreground"
          >
            {isSkipping ? t("wizard.skipping") : t("wizard.skip")}
          </Button>
        )}
      </div>

      <div
        className="flex items-center justify-center gap-2 mb-8"
        role="progressbar"
        aria-valuenow={progressPosition + 1}
        aria-valuemin={1}
        aria-valuemax={totalScreens}
        aria-label={t("wizard.progressLabel")}
      >
        {Array.from({ length: totalScreens }).map((_, index) => (
          <div
            key={index}
            className={`h-1.5 rounded-full transition-[width,background-color] duration-slow ease-emphasized ${
              index === progressPosition
                ? "w-8 bg-primary"
                : index < progressPosition
                  ? "w-1.5 bg-primary/60"
                  : "w-1.5 bg-border"
            }`}
          />
        ))}
      </div>

      <div
        ref={cardRef}
        tabIndex={-1}
        className="rounded-xl border bg-card p-8 outline-none"
      >
        {error && (
          <p role="alert" className="text-sm text-destructive mb-4">
            {error}
          </p>
        )}

        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div
            key={isCompleteScreen ? "complete" : (currentStep?.id ?? "none")}
            custom={direction}
            variants={{
              enter: (dir: number) =>
                reduced
                  ? { opacity: 0 }
                  : { opacity: 0, x: dir * 24, filter: "blur(3px)" },
              center: {
                opacity: 1,
                x: 0,
                filter: "blur(0px)",
                transition: { duration: reduced ? 0 : 0.32, ease: EASE_OUT },
              },
              leave: (dir: number) =>
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      x: dir * -24,
                      filter: "blur(3px)",
                      transition: { duration: 0.16, ease: EASE_IN_OUT },
                    },
            }}
            initial="enter"
            animate="center"
            exit="leave"
          >
            {isCompleteScreen ? (
              <div className="text-center py-2">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 mb-6">
                  <CheckCircle2
                    className="w-8 h-8 text-primary"
                    aria-hidden="true"
                  />
                </div>
                <h2 className="text-xl font-semibold mb-2">
                  {tAny(complete.titleKey)}
                </h2>
                {complete.descriptionKey && (
                  <p className="text-sm text-muted-foreground mb-8">
                    {tAny(complete.descriptionKey)}
                  </p>
                )}
                <Button
                  type="button"
                  className="w-full"
                  onClick={handleComplete}
                  disabled={isPending}
                >
                  {isPending
                    ? t("wizard.finishing")
                    : tAny(complete.ctaLabelKey)}
                </Button>
              </div>
            ) : currentStep ? (
              <OnboardingStep
                step={currentStep}
                answers={answers}
                onAnswerChange={handleAnswerChange}
                onBack={stepIndex > 0 ? handleBack : undefined}
                onNext={handleNext}
                isSubmitting={isPending}
              />
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
