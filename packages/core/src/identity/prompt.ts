/**
 * Facts, written for a system prompt.
 *
 * A fact's value is text a model wrote down from what a user said. Put
 * into a system prompt as it is, it is the one part of the prompt
 * someone outside can shape. This is the way in: each value is passed
 * through `sanitizeForSystemPrompt`, kept to one line, and the whole is
 * checked again, so nothing it returns carries a marker the detector
 * knows. Pure: it reads no database and no request.
 */

import { detectPromptInjection, sanitizeForSystemPrompt } from "../prompt";

/** What a fact needs to be written: `listFacts` rows qualify as they are. */
export type PromptFact = {
  category: string;
  key: string;
  value: unknown;
  confidence: number;
};

export type RenderFactsOptions = {
  /** The most text to return, in characters. Default 2000. */
  maxChars?: number;
  /** Only these categories; every category when omitted. */
  categories?: readonly string[];
  /** Only facts held with at least this confidence, 0 to 1. */
  minConfidence?: number;
};

const DEFAULT_MAX_CHARS = 2_000;
/** A category is an identifier; anything else is not let open a line. */
const PLAIN_WORD = /^[a-z][a-z_]*$/;
const UNNAMED = "fact";

/** A fact's value as a person reads it: the string, or an object's `label`. */
function readable(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "label" in value) {
    const label = (value as { label: unknown }).label;
    if (typeof label === "string") return label;
  }
  return JSON.stringify(value) ?? "";
}

function oneLine(value: unknown): string {
  return sanitizeForSystemPrompt(readable(value)).replace(/\s+/g, " ").trim();
}

/**
 * `- category: value`, one line per fact, in the order given (the order
 * `listFacts` returns: most important and most confident first), until
 * `maxChars` is reached; never part of a line. A value is written as a
 * person reads it: the string, an object's `label`, or JSON for
 * anything else. A fact whose value is nothing once sanitised, or
 * whose line would make the whole read as an instruction, is left out.
 *
 * Returns "" for no facts. Put it under a heading of your own that says
 * what it is ("What the user has told you about themselves:").
 */
export function renderFactsForPrompt(
  facts: readonly PromptFact[],
  options: RenderFactsOptions = {}
): string {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const categories = options.categories ? new Set(options.categories) : null;
  const minConfidence = options.minConfidence ?? 0;

  let text = "";
  for (const fact of facts) {
    if (categories && !categories.has(fact.category)) continue;
    if (fact.confidence < minConfidence) continue;

    const value = oneLine(fact.value);
    if (value === "") continue;
    const category = PLAIN_WORD.test(fact.category) ? fact.category : UNNAMED;
    const line = `- ${category}: ${value}`;

    const next = text === "" ? line : `${text}\n${line}`;
    // Whole lines only: a fact cut in half says something else.
    if (next.length > maxChars) break;
    // Clean values can still meet across a line break and read as one
    // instruction; such a line is left out rather than let through.
    if (detectPromptInjection(next).isInjection) continue;
    text = next;
  }
  return text;
}
