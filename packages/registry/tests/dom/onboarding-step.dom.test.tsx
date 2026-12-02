/**
 * One onboarding step, worked from the keyboard: Enter in a field moves
 * on, as it does in every form, and a group of options is one tab stop
 * whose arrow keys choose.
 */

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import en from "../../base/onboarding/messages/en.json";
import { OnboardingStep } from "../../base/onboarding/components/onboarding-step";
import type {
  OnboardingAnswers,
  OnboardingStepConfig,
} from "../../base/onboarding/lib/onboarding-steps";
import { renderItem } from "./render";

const profile: OnboardingStepConfig = {
  id: "profile",
  titleKey: "onboarding.steps.profile.title",
  fields: [
    {
      id: "displayName",
      type: "text",
      labelKey: "onboarding.steps.profile.label",
      required: true,
    },
  ],
};

const purpose: OnboardingStepConfig = {
  id: "purpose",
  titleKey: "onboarding.steps.purpose.title",
  fields: [
    {
      id: "purpose",
      type: "select-cards",
      labelKey: "onboarding.steps.purpose.label",
      required: true,
      options: ["personal", "team", "clients"].map((value) => ({
        value,
        labelKey: `onboarding.steps.purpose.options.${value}.label`,
      })),
    },
  ],
};

function Harness({
  step,
  onNext,
  initial = {},
  isSubmitting = false,
}: {
  step: OnboardingStepConfig;
  onNext: () => void;
  initial?: OnboardingAnswers;
  isSubmitting?: boolean;
}) {
  const [answers, setAnswers] = useState<OnboardingAnswers>(initial);
  return (
    <OnboardingStep
      step={step}
      answers={answers}
      onAnswerChange={(id, value) =>
        setAnswers((previous) => ({ ...previous, [id]: value }))
      }
      onNext={onNext}
      isSubmitting={isSubmitting}
    />
  );
}

const show = (props: Parameters<typeof Harness>[0]) =>
  renderItem(<Harness {...props} />, { onboarding: en });

describe("OnboardingStep", () => {
  it("moves on when Enter is pressed in a filled field", async () => {
    const onNext = vi.fn();
    const user = userEvent.setup();
    show({ step: profile, onNext });

    await user.type(screen.getByRole("textbox"), "Sarnai{Enter}");

    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("stays when Enter is pressed with a required field empty, or while saving", async () => {
    const onNext = vi.fn();
    const user = userEvent.setup();
    const { unmount } = show({ step: profile, onNext });
    await user.type(screen.getByRole("textbox"), "{Enter}");
    expect(onNext).not.toHaveBeenCalled();
    unmount();

    show({
      step: profile,
      onNext,
      initial: { displayName: "Sarnai" },
      isSubmitting: true,
    });
    await user.type(screen.getByRole("textbox"), "{Enter}");
    expect(onNext).not.toHaveBeenCalled();
  });

  it("starts from an answer the wizard already holds", () => {
    show({
      step: profile,
      onNext: vi.fn(),
      initial: { displayName: "Sarnai" },
    });
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("Sarnai");
  });

  it("makes a group of options one tab stop, chosen with the arrow keys", async () => {
    const user = userEvent.setup();
    show({ step: purpose, onNext: vi.fn() });
    const options = () => screen.getAllByRole("radio");
    const stops = () => options().map((option) => option.tabIndex);

    // Nothing chosen: the first option is where Tab lands.
    expect(stops()).toEqual([0, -1, -1]);

    options()[0]!.focus();
    await user.keyboard("{ArrowDown}");
    expect(options()[1]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(options()[1]);
    expect(stops()).toEqual([-1, 0, -1]);

    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(options()[0]!.getAttribute("aria-checked")).toBe("true");

    await user.keyboard("{ArrowUp}");
    expect(options()[2]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(options()[2]);
  });
});
