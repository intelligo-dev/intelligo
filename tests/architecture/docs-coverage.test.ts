/**
 * What a published entry point exports is written about somewhere a
 * reader looks: a guide, a package README or the migration notes.
 *
 * docs.test.ts holds the docs to the code: a name a page puts in code
 * must exist. This is the other direction. The API reports in each
 * package's `api` folder list every function, constant and class its
 * entry points export; each must be named in the docs.
 *
 * The rule began with exports that predate it and are named nowhere.
 * They are listed in docs-coverage.baseline.json, by entry point. The
 * list may only shrink: a new export has to be documented, and an entry
 * that has since been documented, or is no longer exported, has to
 * leave the list. Types and interfaces are not held to it; the reports
 * list them, and a sentence per type is noise.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { APPS_DIR, PACKAGES_DIR, ROOT, walk } from "./tree";

const BASELINE = JSON.parse(
  readFileSync(path.join(__dirname, "docs-coverage.baseline.json"), "utf8")
) as Record<string, string[]>;

/** The sections of an API report whose names are values, not types. */
const VALUE_SECTIONS = new Set(["function", "const", "class"]);

/** `auth/index` → the functions, constants and classes that entry exports. */
function exportedValues(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const pkg of readdirSync(PACKAGES_DIR).sort()) {
    const apiDir = path.join(PACKAGES_DIR, pkg, "api");
    let reports: string[];
    try {
      reports = readdirSync(apiDir).filter((f) => f.endsWith(".api.md"));
    } catch {
      continue;
    }
    for (const report of reports.sort()) {
      const names: string[] = [];
      let section = "";
      for (const line of readFileSync(path.join(apiDir, report), "utf8").split(
        "\n"
      )) {
        const heading = /^## (\w+)$/.exec(line);
        if (heading) {
          section = heading[1]!;
          continue;
        }
        const name = /^- `([\w$]+)`/.exec(line)?.[1];
        if (name && VALUE_SECTIONS.has(section)) names.push(name);
      }
      found.set(`${pkg}/${report.replace(/\.api\.md$/, "")}`, names);
    }
  }
  return found;
}

/** Everything a reader is pointed at: the site's pages, the READMEs, the migration notes. */
function corpus(): string {
  const markdown = (name: string) => name.endsWith(".md");
  const files = [
    ...walk(path.join(APPS_DIR, "website/src/content/docs"), markdown),
    ...walk(path.join(ROOT, "docs/migrations"), markdown),
    ...readdirSync(PACKAGES_DIR).map((pkg) =>
      path.join(PACKAGES_DIR, pkg, "README.md")
    ),
  ];
  return files
    .map((file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

/** Every identifier the docs hold, so a name is matched whole. */
const words = new Set(corpus().match(/[\w$]+/g) ?? []);
const named = (name: string) => words.has(name);
const exported = exportedValues();

describe("what the packages export is written about", () => {
  it("reads the API reports", () => {
    expect(exported.size).toBeGreaterThan(30);
    expect(exported.get("auth/index")).toContain("requireWorkspace");
  });

  it("every exported function, constant and class is named in a guide, a README or the migration notes", () => {
    const missing: string[] = [];
    for (const [entry, names] of exported) {
      const known = new Set(BASELINE[entry] ?? []);
      for (const name of names) {
        if (!named(name) && !known.has(name)) missing.push(`${entry}: ${name}`);
      }
    }
    expect(
      missing,
      "document these where a reader of that package looks (its README, or a guide)"
    ).toEqual([]);
  });

  it("the list of exports named nowhere only shrinks", () => {
    const stale: string[] = [];
    for (const [entry, names] of Object.entries(BASELINE)) {
      const current = new Set(exported.get(entry) ?? []);
      for (const name of names) {
        if (!current.has(name)) stale.push(`${entry}: ${name} is not exported`);
        else if (named(name)) stale.push(`${entry}: ${name} is documented`);
      }
    }
    expect(stale, "remove these from docs-coverage.baseline.json").toEqual([]);
  });
});
