/**
 * `container` in Tailwind 4 sets a width at each breakpoint and nothing
 * else: no auto margin, no padding. A page wrapped in it alone sits
 * against the left edge of its region and touches the sides of a phone,
 * so wherever the class is used it is centred and given a gutter in so
 * many words.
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

/** A class string that holds `container` as a class of its own. */
const WITH_CONTAINER =
  /className="([^"]*(?<![\w@/-])container(?![\w/-])[^"]*)"/g;

describe("the container class", () => {
  const uses = sources(BASE).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(WITH_CONTAINER)].map((match) => ({
      file: path.relative(BASE, file),
      classes: match[1]!.split(/\s+/),
    }))
  );

  it("is used by the registry's pages", () => {
    expect(uses.length).toBeGreaterThan(4);
  });

  it("is always centred and given a gutter", () => {
    const bare = uses
      .filter(
        ({ classes }) =>
          !classes.includes("mx-auto") ||
          !classes.some((name) => /^px-\d/.test(name))
      )
      .map(({ file, classes }) => `${file}: ${classes.join(" ")}`);
    expect(
      bare,
      "container has no margin and no padding of its own: add mx-auto and px-4"
    ).toEqual([]);
  });
});
