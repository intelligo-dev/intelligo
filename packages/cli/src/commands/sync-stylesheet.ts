/**
 * The app's stylesheet around an install. It is no item's file: the
 * base item writes its tokens into it, so no check covers what an
 * install does to it. One the app owns (`registry.owned` in the
 * manifest) goes back as it was, and the tokens the registry's has that
 * it lacks are named; any other is copied aside when the install
 * changes a token's value. Either way a brand is never lost unseen, and
 * neither is a token a new component needs.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { readManifest } from "../manifest.js";
import { backUpContents } from "./backup.js";

/** Each custom property a stylesheet declares, with its values in order. */
function tokens(css: string): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+);/g)) {
    const name = match[1]!;
    values.set(name, [...(values.get(name) ?? []), match[2]!.trim()]);
  }
  return values;
}

/**
 * The custom properties whose value differs between two stylesheets,
 * by name, for those both declare. A property declared in several
 * blocks (`:root`, `.dark`) is compared occurrence by occurrence, in
 * order, so a dark value changed alone still counts.
 */
export function changedTokens(before: string, after: string): string[] {
  const is = tokens(after);
  return [...tokens(before)]
    .filter(([name, values]) => {
      const now = is.get(name);
      return now !== undefined && now.join("|") !== values.join("|");
    })
    .map(([name]) => name);
}

/** The custom properties `installed` declares and `kept` does not. */
export function missingTokens(kept: string, installed: string): string[] {
  const has = tokens(kept);
  return [...tokens(installed).keys()].filter((name) => !has.has(name));
}

/** The stylesheet `components.json` names, or null when there is none. */
export function stylesheetPath(appRoot: string): string | null {
  const file = path.join(appRoot, "components.json");
  if (!existsSync(file)) return null;
  try {
    const css = (
      JSON.parse(readFileSync(file, "utf8")) as { tailwind?: { css?: unknown } }
    ).tailwind?.css;
    return typeof css === "string" ? css : null;
  } catch {
    return null;
  }
}

/** The stylesheet as it is before an install, and what to do after. */
export function snapshotStylesheet(
  appRoot: string,
  cssPath: string | undefined
): {
  /** Adds an owned stylesheet to what the install must put back. */
  keep(kept: Map<string, string>): void;
  /**
   * Once the install has written and before anything is put back:
   * reads what the registry's stylesheet is now.
   */
  installed(): void;
  /** After the install: says what changed, or what an owned one lacks. */
  report(log: (line: string) => void): void;
} {
  const before =
    cssPath && existsSync(path.join(appRoot, cssPath))
      ? readFileSync(path.join(appRoot, cssPath), "utf8")
      : null;
  if (!cssPath || before === null) {
    return { keep() {}, installed() {}, report() {} };
  }
  const owned = cssPath in (readManifest(appRoot)?.registry?.owned ?? {});
  let written: string | null = null;

  return {
    keep(kept) {
      if (owned) kept.set(cssPath, before);
    },
    installed() {
      written = readFileSync(path.join(appRoot, cssPath), "utf8");
    },
    report(log) {
      if (owned) {
        const missing = written === null ? [] : missingTokens(before, written);
        if (missing.length === 0) return;
        log(
          [
            `${cssPath} is yours (registry.owned) and was kept; it lacks ${missing.length} token(s) the registry's stylesheet declares:`,
            `  ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? ", …" : ""}`,
            "A component that uses one renders without it: add them to your stylesheet, with the values the design-system base item gives or your own.",
          ].join("\n")
        );
        return;
      }
      const after = readFileSync(path.join(appRoot, cssPath), "utf8");
      const changed = changedTokens(before, after);
      if (changed.length === 0) return;
      const dir = backUpContents(appRoot, new Map([[cssPath, before]]));
      log(
        [
          `The install changed ${changed.length} token value(s) in ${cssPath}; the app's copy is in ${dir}:`,
          `  ${changed.slice(0, 12).join(", ")}${changed.length > 12 ? ", …" : ""}`,
          `To keep your own stylesheet through a sync, list ${cssPath} under registry.owned in intelligo.manifest.json.`,
        ].join("\n")
      );
    },
  };
}
