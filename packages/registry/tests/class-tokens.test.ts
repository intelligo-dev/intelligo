/**
 * A class list is split on whitespace, so two classes written without
 * the space between them are one class that matches nothing, and the
 * page loses both rules without an error anywhere. An arbitrary-variant
 * class starts with `[&` or follows a variant's colon; one found in the
 * middle of a token is the end of a class run into the start of the
 * next.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const BASE = path.resolve(__dirname, "../base");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx$/.test(entry.name) ? [full] : [];
  });
}

/** `[&` anywhere but at a token's start or straight after a `:`. */
const RUN_TOGETHER = /[^\s:"'`{(]\[&/;

describe("class lists in registry components", () => {
  it("never run two classes together", () => {
    const offenders = sources(BASE).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          (line.match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? [])
            .flatMap((literal) => literal.slice(1, -1).split(/\s+/))
            .filter((token) => RUN_TOGETHER.test(token))
            .map(
              (token) => `${path.relative(BASE, file)}:${index + 1}  ${token}`
            )
        )
    );
    expect(offenders).toEqual([]);
  });
});
