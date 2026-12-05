/**
 * Generated-source manifest.
 *
 * Intelligo generates starting source into the consumer's repository
 * and then stops owning it. That promise needs a mechanism,
 * because "never overwrite a customized file" requires knowing which
 * files were generated, from which template version, and whether the
 * consumer has since edited them.
 *
 * The manifest records a content hash per generated file at the moment
 * it was written. A file whose hash still matches was not touched and
 * can be re-generated safely; one whose hash differs is the consumer's
 * code now, and an upgrade may only show them a diff.
 *
 * Deliberately not a lockfile of package versions: it tracks template
 * provenance, not dependencies.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MANIFEST_FILE = "intelligo.manifest.json";

export type GeneratedFile = {
  /** Path relative to the consumer application root. */
  path: string;
  /** sha256 of the contents Intelligo wrote. */
  hash: string;
};

export type FeatureEntry = {
  templateVersion: string;
  files: GeneratedFile[];
  /**
   * Placeholder substitutions the files were generated with
   * (`__APP_NAME__` → "acme"). Recorded so an upgrade check can hash the
   * template *as it would be written for this app*; the raw template
   * would make every substituted file look permanently outdated.
   */
  variables?: Record<string, string>;
  /**
   * Files this feature wrote that a registry install has since replaced
   * (the scaffold's globals.css once the design-system base lands):
   * `intelligo sync` owns them now, so `upgrade --check` neither
   * compares them nor offers them as new, and `add` does not write them
   * back.
   */
  handedOver?: string[];
};

/**
 * Registry items `intelligo sync` installed: which items the app keeps
 * in sync, the framework version they came from, and — per installed
 * file that is not a seam or a message file — the hash of the file as
 * written (after shadcn's normalisation, see `asInstalled`). A file
 * whose hash still matches was not edited since, so a newer registry
 * may replace it; one that differs was edited by hand.
 */
export type RegistryEntry = {
  version: string;
  items: string[];
  files: Record<string, string>;
  /**
   * Each seam's default as the registry shipped it at the last sync, by
   * hash: when a release changes a default, the app's own copy — kept
   * as it is — may need the change too.
   */
  seams?: Record<string, string>;
  /**
   * Every message the registry shipped at the last sync, by file and
   * dotted key, as a short hash of its value: a value that still
   * matches was never reworded, so a release's new text may replace it.
   */
  messages?: Record<string, Record<string, string>>;
  /**
   * Installed files the app has taken over, each with why: written by
   * hand in the manifest, never by a command. `intelligo sync` keeps
   * such a file as the app has it and `--check` does not fail on it,
   * the way a copied shadcn component is the app's own; `files` then
   * holds the registry's version at the last sync, so a release that
   * changes the file is reported.
   */
  owned?: Record<string, string>;
};

export type Manifest = {
  schemaVersion: 1;
  frameworkVersion: string;
  features: Record<string, FeatureEntry>;
  registry?: RegistryEntry;
  /**
   * What `intelligo doctor --actions` is told about the app's own
   * code, written by hand: `guards` are functions of the app's that
   * refuse a caller, as `<import specifier>#<export>`, and `public`
   * are the server actions and route handlers anyone may call, as
   * `<file>#<export>`, each with why.
   */
  actions?: {
    guards?: string[];
    public?: Record<string, string>;
  };
};

/** A file's text with LF line endings, whatever the checkout wrote. */
export function withLf(contents: string): string {
  return contents.replace(/\r\n/g, "\n");
}

/**
 * The hash a file is compared by. Taken of the text with LF line
 * endings: Git on Windows checks files out with CRLF by default, and
 * that checkout holds the same files as the one that recorded the hash.
 */
export function hashContents(contents: string): string {
  return createHash("sha256").update(withLf(contents)).digest("hex");
}

export function emptyManifest(frameworkVersion: string): Manifest {
  return { schemaVersion: 1, frameworkVersion, features: {} };
}

/**
 * A path as someone typed it, as the manifest records it: relative to
 * the app, with forward slashes. `./lib/plans.ts`, an absolute path and
 * Windows' `lib\plans.ts` all name the recorded `lib/plans.ts`.
 */
export function recordedPath(appRoot: string, typed: string): string {
  const absolute = path.resolve(appRoot, typed.replace(/\\/g, "/"));
  return path.relative(appRoot, absolute).split(path.sep).join("/");
}

export function readManifest(appRoot: string): Manifest | null {
  const file = path.join(appRoot, MANIFEST_FILE);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

export function writeManifest(appRoot: string, manifest: Manifest): void {
  writeFileSync(
    path.join(appRoot, MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`
  );
}

/**
 * Record a feature's generated files, replacing any previous entry for
 * the same feature — re-generating is how a consumer accepts a new
 * template version, and the recorded hashes must then describe what is
 * actually on disk.
 */
export function recordFeature(
  manifest: Manifest,
  feature: string,
  templateVersion: string,
  files: GeneratedFile[],
  variables?: Record<string, string>
): Manifest {
  const handedOver = manifest.features[feature]?.handedOver;
  return {
    ...manifest,
    features: {
      ...manifest.features,
      [feature]: {
        templateVersion,
        files,
        ...(variables ? { variables } : {}),
        ...(handedOver?.length ? { handedOver } : {}),
      },
    },
  };
}

/**
 * Move `paths` out of a feature's generated files into its `handedOver`
 * list. A no-op for a feature the manifest does not record.
 */
export function handOver(
  manifest: Manifest,
  feature: string,
  paths: readonly string[]
): Manifest {
  const entry = manifest.features[feature];
  if (!entry || paths.length === 0) return manifest;
  const moved = new Set(paths);
  return {
    ...manifest,
    features: {
      ...manifest.features,
      [feature]: {
        ...entry,
        files: entry.files.filter((f) => !moved.has(f.path)),
        handedOver: [
          ...new Set([...(entry.handedOver ?? []), ...paths]),
        ].sort(),
      },
    },
  };
}
