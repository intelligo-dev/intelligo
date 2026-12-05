/**
 * What `sync --check` found, as an exit code and as text.
 */

import type { SyncFileState, SyncReport } from "./sync.js";

const FAILING: ReadonlySet<SyncFileState> = new Set([
  "outdated",
  "edited",
  "differs",
  "missing",
  "messages-behind",
  "messages-arguments",
  "locale-behind",
]);

/** What `sync` says when the manifest records no item and none is named. */
export function formatNothingRecorded(present: readonly string[]): string {
  return [
    "No synced items are recorded in intelligo.manifest.json yet.",
    "Name the items this app installs from the registry, once:",
    "",
    `  intelligo sync ${present.join(" ")}`,
    "",
    "(these are the items whose files are present — leave out any whose",
    "path your product uses for a page of its own)",
  ].join("\n");
}

/**
 * What a command says about recorded items its registry does not ship:
 * ones a later release retired, or ones a newer CLI recorded.
 */
export function formatGone(gone: readonly string[]): string {
  return (
    `This CLI's registry does not ship ${gone.join(", ")}, recorded in intelligo.manifest.json: ` +
    `left as ${gone.length === 1 ? "it is" : "they are"}. ` +
    `\`intelligo remove <item>\` forgets one and keeps its files.`
  );
}

export function syncCheckExitCode(report: SyncReport): number {
  return report.entries.some((e) => FAILING.has(e.state)) ? 1 : 0;
}

export function formatSyncReport(report: SyncReport): string {
  const counts = new Map<SyncFileState, number>();
  for (const e of report.entries) {
    counts.set(e.state, (counts.get(e.state) ?? 0) + 1);
  }
  const lines = [
    `Registry ${report.version}: ${report.items.length} item(s), ${report.entries.length} file(s) — ` +
      [...counts].map(([state, n]) => `${n} ${state}`).join(", "),
  ];
  const HINT: Partial<Record<SyncFileState, string>> = {
    outdated: "a newer registry version — `intelligo sync` replaces it",
    edited:
      "edited by hand — move the change into a seam, ask for one upstream, or take the file over by listing it under registry.owned in intelligo.manifest.json",
    differs: "not what the registry ships, and never synced",
    missing: "not installed",
    "messages-behind":
      "lacks registry keys, or holds text the registry has since reworded or dropped — `intelligo sync` updates them",
    "messages-arguments":
      "your wording uses an argument the registry's text no longer passes — it would render the placeholder; reword it",
    "locale-behind":
      "lacks keys the app's English copy has — translate them; sync never writes another locale",
  };
  const orphaned = report.entries.filter((e) => e.state === "orphaned");
  if (orphaned.length > 0) {
    lines.push(
      "",
      "orphaned (an earlier release shipped it, this one does not — delete it once nothing imports it):"
    );
    for (const e of orphaned) lines.push(`  ${e.path}`);
  }
  const changedSeams = report.entries.filter((e) => e.state === "seam-changed");
  if (changedSeams.length > 0) {
    lines.push(
      "",
      "seam-changed (the registry's default for this seam changed; yours is kept — `intelligo sync --diff <path>` shows what is new):"
    );
    for (const e of changedSeams) lines.push(`  ${e.path}  [${e.item}]`);
  }
  const ownedChanged = report.entries.filter(
    (e) => e.state === "owned-changed"
  );
  if (ownedChanged.length > 0) {
    lines.push(
      "",
      "owned-changed (the manifest's `owned` keeps your copy; the registry's version has changed since the last sync — `intelligo sync --diff <path>` shows what is new):"
    );
    for (const e of ownedChanged) lines.push(`  ${e.path}  [${e.item}]`);
  }
  const ownedUnmatched = report.entries.filter(
    (e) => e.state === "owned-unmatched"
  );
  if (ownedUnmatched.length > 0) {
    lines.push(
      "",
      "owned-unmatched (the manifest's `owned` names it, and no installed item ships a file at that path, so the entry protects nothing — check the spelling, or remove it):"
    );
    for (const e of ownedUnmatched) lines.push(`  ${e.path}`);
  }
  const changedMessages = report.entries.filter(
    (e) => e.state === "messages-changed"
  );
  if (changedMessages.length > 0) {
    lines.push(
      "",
      "messages-changed (you reworded these and the registry's text has since changed or gone; yours is kept):"
    );
    for (const e of changedMessages) {
      lines.push(`  ${e.path}  [${e.item}] — ${keyList(e.missingKeys ?? [])}`);
    }
  }
  for (const state of FAILING) {
    const group = report.entries.filter((e) => e.state === state);
    if (group.length === 0) continue;
    lines.push("", `${state} (${HINT[state]}):`);
    for (const e of group) {
      const keys = e.missingKeys ? ` — ${keyList(e.missingKeys)}` : "";
      lines.push(`  ${e.path}  [${e.item}]${keys}`);
    }
  }
  if (!report.entries.some((e) => FAILING.has(e.state))) {
    lines.push(
      "✓ every installed file is the registry's, seams and owned files aside"
    );
  }
  return lines.join("\n");
}

function keyList(keys: readonly string[]): string {
  const more = keys.length > 5 ? `, +${keys.length - 5}` : "";
  return `${keys.slice(0, 5).join(", ")}${more}`;
}
