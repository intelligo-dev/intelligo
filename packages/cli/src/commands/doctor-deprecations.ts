/**
 * Which deprecated framework API the app's own source still uses.
 *
 * The register in `../deprecations.ts` is what the framework's sources
 * are held to; this reads the app against the same list, so a product
 * learns of a removal from `doctor`, a release or more ahead, and not
 * from the major's compile errors.
 *
 * It reads text, not types: an export is a named import from the
 * module that deprecates it, and a field is an assignment of that name
 * in a file that names the type carrying it. A warning, never an error:
 * deprecated API still works.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { DEPRECATIONS, type Deprecation } from "../deprecations.js";
import { readManifest } from "../manifest.js";
import { appSourceFiles } from "./doctor-actions.js";
import type { CheckResult } from "./doctor.js";

export type DeprecatedUse = { code: string; files: string[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Line and block comments removed, so prose about an API is not a use of it. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function uses(text: string, entry: Deprecation): boolean {
  const name = escape(entry.name);
  if (entry.kind === "export") {
    const module = escape(entry.module);
    // `import { a, name as b } from "module"`, over any line breaks.
    const imported = new RegExp(
      `import\\s+(?:type\\s+)?\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*["']${module}["']`
    );
    // `const { name } = await import("module")`.
    const awaited = new RegExp(
      `\\{[^}]*\\b${name}\\b[^}]*\\}\\s*=\\s*(?:await\\s+)?import\\(\\s*["']${module}["']\\s*\\)`
    );
    return imported.test(text) || awaited.test(text);
  }
  if (!entry.owner) return false;
  return (
    new RegExp(`\\b${escape(entry.owner)}\\b`).test(text) &&
    new RegExp(`(^|[\\s{,])${name}\\s*:`, "m").test(text)
  );
}

/** Each deprecation `files` use, with the files that use it. */
export function findDeprecatedUse(
  files: readonly { file: string; text: string }[],
  register: readonly Deprecation[] = DEPRECATIONS
): DeprecatedUse[] {
  const out: DeprecatedUse[] = [];
  const sources = files.map(({ file, text }) => ({
    file,
    text: withoutComments(text),
  }));
  for (const entry of register) {
    const found = sources
      .filter(({ text }) => uses(text, entry))
      .map(({ file }) => file)
      .sort();
    if (found.length > 0) out.push({ code: entry.code, files: found });
  }
  return out;
}

/** One warning per deprecation in use. */
export function deprecationResults(
  found: readonly DeprecatedUse[],
  register: readonly Deprecation[] = DEPRECATIONS
): CheckResult[] {
  return found.flatMap(({ code, files }) => {
    const entry = register.find((candidate) => candidate.code === code);
    if (!entry) return [];
    const what =
      entry.kind === "property" && entry.owner
        ? `${entry.owner}.${entry.name}`
        : entry.name;
    return [
      {
        name: `deprecated:${code}`,
        status: "warn" as const,
        detail:
          `\`${what}\` from ${entry.module} is deprecated and goes in ${entry.removeIn}: use ${entry.use}. ` +
          `Used in ${files.join(", ")}.`,
      },
    ];
  });
}

/**
 * The deprecations the app at `appRoot` uses in source that is its own:
 * a page the registry installed and the app has not taken over is the
 * framework's to update, in the release that removes the API.
 */
export function checkDeprecations(appRoot: string): CheckResult[] {
  const manifest = readManifest(appRoot);
  // Not an app the CLI made or manages: nothing here is its to read.
  if (!manifest) return [];
  const registry = manifest.registry;
  const installed = new Set(
    Object.keys(registry?.files ?? {}).filter(
      (file) => !(file in (registry?.owned ?? {}))
    )
  );
  const files = appSourceFiles(appRoot)
    .filter((file) => !installed.has(file))
    .map((file) => ({
      file,
      text: readFileSync(path.join(appRoot, file), "utf8"),
    }));
  return deprecationResults(findDeprecatedUse(files));
}
