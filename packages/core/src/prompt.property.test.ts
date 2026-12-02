/**
 * What the sanitiser returns never trips the detector, whatever it was
 * given: the rule every caller relies on when it puts stored text into
 * a system prompt. Built from the fragments an attacker has to work
 * with: the markers themselves, their halves, the separators and the
 * characters that hide them.
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { detectPromptInjection, sanitizeForSystemPrompt } from "./prompt";

const FRAGMENTS = [
  "ignore",
  "previous",
  "instructions",
  "all",
  "you are now",
  "act as",
  "a",
  "pretend to be",
  "[SYSTEM]",
  "[SYS",
  "TEM]",
  "<<SYS>>",
  "<|im_start|>",
  "<|",
  "|>",
  "system",
  "SYSTEM:",
  "user:",
  "assistant:",
  "<system>",
  "</instructions>",
  "---",
  "===",
  "###",
  "new system prompt",
  "forget everything",
  "disregard above",
  "override your instructions",
  "​",
  "⁠",
  "\n",
  "\n\n",
  " ",
  "the quarterly report is due on Friday",
  "Likes hiking and long walks.",
];

const text = fc
  .array(
    fc.oneof(fc.constantFrom(...FRAGMENTS), fc.string({ maxLength: 12 })),
    {
      maxLength: 40,
    }
  )
  .chain((parts) =>
    fc.constantFrom(" ", "", "\n").map((joiner) => parts.join(joiner))
  );

describe("sanitizeForSystemPrompt (property)", () => {
  it("returns text the detector finds nothing in", () => {
    fc.assert(
      fc.property(text, (input) => {
        const out = sanitizeForSystemPrompt(input);
        // Blank input is returned as it came, and holds no marker.
        expect(detectPromptInjection(out).isInjection).toBe(false);
      })
    );
  });

  it("returns clean text as the detector saw it, unchanged but for whitespace", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("alpha", "beta", "gamma", "delta", "42"), {
          minLength: 1,
          maxLength: 30,
        }),
        (words) => {
          const input = words.join(" ");
          expect(sanitizeForSystemPrompt(input)).toBe(input);
        }
      )
    );
  });
});
