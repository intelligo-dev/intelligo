/**
 * A control that appears when its row is hovered never appears on a
 * touch screen, where nothing hovers: the target is there and can be
 * tapped, and nobody can see it. Every file that hides something until
 * hover therefore also shows it to a coarse pointer.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const BASE = path.resolve(__dirname, "../base");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** `group-hover:opacity-100`, with or without a named group. */
const REVEALED_ON_HOVER = /\bgroup-hover(?:\/[\w-]+)?:opacity-100\b/;
const HIDDEN = /(?<![\w:-])opacity-0\b/;
const SHOWN_TO_TOUCH = /\bpointer-coarse:opacity-100\b/;

describe("controls revealed on hover", () => {
  const revealing = sources(BASE).filter((file) => {
    const source = readFileSync(file, "utf8");
    return REVEALED_ON_HOVER.test(source) && HIDDEN.test(source);
  });

  it("finds the files that hide a control until hover", () => {
    expect(revealing.length).toBeGreaterThan(3);
  });

  it("are shown to a touch screen too", () => {
    const invisible = revealing
      .filter((file) => !SHOWN_TO_TOUCH.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(BASE, file));
    expect(
      invisible,
      "add pointer-coarse:opacity-100 beside the hover reveal: on a phone nothing hovers"
    ).toEqual([]);
  });
});
