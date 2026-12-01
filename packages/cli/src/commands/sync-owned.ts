/**
 * Files the app took over: `registry.owned` in intelligo.manifest.json,
 * each path with its reason, written by hand. What `sync --check` says
 * about them.
 */

import { hashContents } from "../manifest.js";
import { asInstalled } from "../registry-bundle.js";
import { stylesheetPath } from "./sync-stylesheet.js";
import type { SyncEntry } from "./sync.js";

/**
 * An owned file is compared with nothing: only whether the registry's
 * version moved since the last sync is reported. `recordedHash` is the
 * registry's version at that sync.
 */
export function ownedEntry(
  at: { item: string; path: string },
  shipped: string,
  local: string,
  recordedHash: string | undefined
): SyncEntry {
  const moved =
    recordedHash !== undefined &&
    recordedHash !== hashContents(asInstalled(shipped)) &&
    asInstalled(local) !== asInstalled(shipped);
  return { ...at, state: moved ? "owned-changed" : "owned" };
}

/**
 * Entries that protect nothing: a path no installed item ships and that
 * is not the stylesheet. A misspelt path, or a file of shadcn's own,
 * which sync never tracked.
 */
export function unmatchedOwned(
  appRoot: string,
  owned: Record<string, string>,
  shipped: ReadonlySet<string>
): SyncEntry[] {
  const css = stylesheetPath(appRoot);
  return Object.keys(owned)
    .filter((target) => !shipped.has(target) && target !== css)
    .map((target) => ({ item: "", path: target, state: "owned-unmatched" }));
}
