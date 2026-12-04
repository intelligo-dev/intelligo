/**
 * `doctor`'s check that the framework an app has installed is one
 * framework: every `@intelligo-dev/*` package at the same version, and
 * one copy of core.
 *
 * The packages are released together and import each other's
 * internals. Two at different versions is a mix nobody tested; two
 * copies of core is two sets of registries, so what the composition
 * root registers in one (plans, the database handle, the email
 * provider) the other reads as empty. Neither fails with an error that
 * says so. Both come from a partial upgrade or from a lockfile that
 * resolved a peer two ways.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import type { CheckResult } from "./doctor.js";

const SCOPE = "@intelligo-dev/";
const CORE = `${SCOPE}core`;
/** Tools, not runtime: released with the rest, never imported by the app. */
const NOT_RUNTIME = new Set([`${SCOPE}cli`]);

type Manifest = {
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function readManifest(file: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Manifest;
  } catch {
    return null;
  }
}

/** Where `name` resolves from `from`, as Node looks: each directory's node_modules, upwards. */
function resolveDir(from: string, name: string): string | null {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", ...name.split("/"));
    if (existsSync(path.join(candidate, "package.json"))) {
      // A package manager's link and its target are one copy.
      return realpathSync(candidate);
    }
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Nothing for an app whose installed packages agree, or with none
 * installed; otherwise one `versions` error per problem, each naming
 * the packages and what to do.
 */
export function checkPackageVersions(root: string): CheckResult[] {
  const manifest = readManifest(path.join(root, "package.json"));
  if (!manifest) return [];
  const declared = Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  }).filter((name) => name.startsWith(SCOPE) && !NOT_RUNTIME.has(name));

  const installed = declared
    .map((name) => ({ name, dir: resolveDir(root, name) }))
    .filter((entry): entry is { name: string; dir: string } => !!entry.dir)
    .map((entry) => ({
      ...entry,
      version: readManifest(path.join(entry.dir, "package.json"))?.version,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (installed.length === 0) return [];

  const results: CheckResult[] = [];

  const versions = new Set(installed.map((entry) => entry.version));
  if (versions.size > 1) {
    results.push({
      name: "versions",
      status: "error",
      detail:
        `The installed ${SCOPE}* packages are not at the same version: ` +
        installed.map((e) => `${e.name} ${e.version ?? "?"}`).join(", ") +
        ". They are released together; set every one to the same version and install again.",
    });
  }

  // Core as the app sees it, and as each framework package sees it.
  const cores = new Map<string, string[]>();
  const seen = (dir: string | null, by: string) => {
    if (dir) cores.set(dir, [...(cores.get(dir) ?? []), by]);
  };
  seen(resolveDir(root, CORE), "the app");
  for (const entry of installed) {
    if (entry.name !== CORE) seen(resolveDir(entry.dir, CORE), entry.name);
  }
  if (cores.size > 1) {
    const [, ...others] = [...cores.values()];
    results.push({
      name: "versions",
      status: "error",
      detail:
        `${cores.size} copies of ${CORE} are installed: ` +
        `${others.flat().join(", ")} ${others.flat().length === 1 ? "loads" : "load"} a different one than the app does. ` +
        "What the composition root registers in one, the other does not see. " +
        "Align the versions, then `npm dedupe` or `pnpm dedupe`.",
    });
  }

  return results;
}
