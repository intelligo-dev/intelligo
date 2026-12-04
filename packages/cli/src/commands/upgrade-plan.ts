/**
 * `intelligo upgrade`, with no flag: the plan for moving this app to
 * the CLI's version, in the order an upgrade is done.
 *
 * Every part of it is a check that already exists as a command of its
 * own: the installed packages against the CLI, `migrate --check`, `sync
 * --check`, `upgrade --check` and the deprecations `doctor` reports.
 * Run one after another they are five outputs to read and put in order;
 * this is that order, with what to run at each step. It reads, and
 * changes nothing: applying a step stays the developer's call.
 */

import type { CheckResult } from "./doctor.js";
import type { MigrateState } from "./migrate-check.js";
import type { SyncFileState, SyncReport } from "./sync.js";
import type { UpgradeReport } from "./upgrade-check.js";

export type UpgradePlanInputs = {
  /** The version this CLI carries: where the plan leads. */
  cliVersion: string;
  /** The installed `@intelligo-dev/core`, or null when it is not installed. */
  installedVersion: string | null;
  /** What the package-version check found. */
  versionChecks: readonly CheckResult[];
  /** What `migrate --check` found; null when no database was asked. */
  migrations: { state: MigrateState; pending: readonly string[] } | null;
  /** What `sync --check` found; null when there is nothing to compare. */
  pages: SyncReport | null;
  /** What `upgrade --check` found. */
  files: UpgradeReport;
  /** The deprecation warnings `doctor` reports. */
  deprecations: readonly CheckResult[];
};

export type UpgradeStep = {
  key: "packages" | "database" | "pages" | "files" | "deprecations";
  title: string;
  /** `unknown`: this run could not find out. */
  status: "done" | "todo" | "unknown";
  lines: string[];
  /** The command that does the step, or explains it. */
  run?: string;
};

export type UpgradePlan = {
  from: string | null;
  to: string;
  steps: UpgradeStep[];
  /** How many steps have something to do. */
  todo: number;
};

const GUIDE = "https://intelligo.dev/docs/guides/upgrading";

function packagesStep(inputs: UpgradePlanInputs): UpgradeStep {
  const title = "Packages";
  const { installedVersion: installed, cliVersion: target } = inputs;
  const mismatches = inputs.versionChecks
    .filter((check) => check.status === "error")
    .map((check) => check.detail);
  if (installed === null) {
    return {
      key: "packages",
      title,
      status: "unknown",
      lines: ["@intelligo-dev/core is not installed here."],
    };
  }
  if (installed === target && mismatches.length === 0) {
    return {
      key: "packages",
      title,
      status: "done",
      lines: [`Every @intelligo-dev/* package is at ${target}.`],
    };
  }
  return {
    key: "packages",
    title,
    status: "todo",
    lines: [
      ...(installed === target
        ? []
        : [
            `@intelligo-dev/core is ${installed}; this CLI is ${target}. The packages move together, the CLI with them.`,
          ]),
      ...mismatches,
    ],
    run: `pnpm add @intelligo-dev/core@${target}   # and every other @intelligo-dev/* package, at @${target}`,
  };
}

const DATABASE: Record<
  Exclude<MigrateState, "up_to_date" | "pending">,
  string
> = {
  fresh: "The database is empty: the first migrate creates the schema.",
  ahead:
    "The database has migrations this checkout does not know: it is ahead of the packages.",
  unmanaged:
    "The schema exists and no migration is recorded: the database was provisioned without the chain.",
  legacy:
    "The database is on the chain from before 1.0, which this release adopts or completes.",
};

function databaseStep(inputs: UpgradePlanInputs): UpgradeStep {
  const title = "Database";
  const found = inputs.migrations;
  if (found === null) {
    return {
      key: "database",
      title,
      status: "unknown",
      lines: [
        "No database was asked. Set DATABASE_URL (and run without --offline) to see what is pending.",
      ],
      run: "intelligo migrate --check",
    };
  }
  if (found.state === "up_to_date") {
    return {
      key: "database",
      title,
      status: "done",
      lines: ["Every migration of this release is applied."],
    };
  }
  if (found.state === "pending") {
    return {
      key: "database",
      title,
      status: "todo",
      lines: [
        `${found.pending.length} migration(s) to apply before the new code is deployed: ${found.pending.join(", ")}.`,
      ],
      run: "intelligo migrate",
    };
  }
  return {
    key: "database",
    title,
    status: "todo",
    lines: [DATABASE[found.state]],
    run:
      found.state === "fresh"
        ? "intelligo migrate"
        : "intelligo migrate --check",
  };
}

/** States a sync resolves by itself. */
const SYNCED: ReadonlySet<SyncFileState> = new Set([
  "outdated",
  "missing",
  "messages-behind",
  "locale-behind",
]);
/** States that need the developer to look first. */
const DECIDE: Partial<Record<SyncFileState, string>> = {
  edited: "edited by hand: sync keeps it unless forced",
  differs: "differs from the registry and no sync recorded it",
  "seam-changed": "a seam whose shipped default changed: read the new one",
  "owned-changed": "yours, and the registry's version changed",
  "messages-changed": "you reworded text the registry changed: yours is kept",
  "messages-arguments":
    "your wording uses an argument the text no longer passes",
  orphaned: "no installed item ships it now",
};

function pagesStep(inputs: UpgradePlanInputs): UpgradeStep {
  const title = "Installed pages";
  const report = inputs.pages;
  if (report === null) {
    return {
      key: "pages",
      title,
      status: "unknown",
      lines: ["No synced pages are recorded, or this CLI has no registry."],
      run: "intelligo sync --check",
    };
  }
  const replaced = report.entries.filter((entry) => SYNCED.has(entry.state));
  const decide = report.entries.filter((entry) => entry.state in DECIDE);
  if (replaced.length === 0 && decide.length === 0) {
    return {
      key: "pages",
      title,
      status: "done",
      lines: ["Every installed page is the registry's, or yours on purpose."],
    };
  }
  return {
    key: "pages",
    title,
    status: "todo",
    lines: [
      ...(replaced.length > 0
        ? [`${replaced.length} file(s) a sync brings up to this release.`]
        : []),
      ...decide.map((entry) => `${entry.path}: ${DECIDE[entry.state]}`),
    ],
    run: "intelligo sync",
  };
}

function filesStep(inputs: UpgradePlanInputs): UpgradeStep {
  const title = "Your scaffold files";
  const { files } = inputs;
  const moved = Object.entries(files.installedVersion)
    .filter(([feature, installed]) => {
      const latest = files.templateVersion[feature];
      return latest !== undefined && latest !== installed;
    })
    .map(
      ([feature, installed]) =>
        `${feature}: ${installed} → ${files.templateVersion[feature]}`
    );
  const lines = files.items.flatMap((item) => {
    if (item.state === "outdated") {
      return [
        `${item.path}: the template changed and you had not: safe to regenerate`,
      ];
    }
    if (item.state === "new") {
      return [`${item.path}: new in the template`];
    }
    if (item.state === "conflict") {
      return [
        `${item.path}: the template changed and so did you: intelligo upgrade --diff ${item.path}`,
      ];
    }
    return [];
  });
  if (lines.length === 0) {
    return {
      key: "files",
      title,
      status: "done",
      lines: ["No template changed under a file you have not made your own."],
    };
  }
  return {
    key: "files",
    title,
    status: "todo",
    lines: [...moved, ...lines],
    run: "intelligo upgrade --check",
  };
}

function deprecationsStep(inputs: UpgradePlanInputs): UpgradeStep {
  const title = "Deprecations";
  const lines = inputs.deprecations.map((check) => check.detail);
  return lines.length === 0
    ? {
        key: "deprecations",
        title,
        status: "done",
        lines: ["Your own source uses no API the next major removes."],
      }
    : { key: "deprecations", title, status: "todo", lines };
}

/** The plan, from what the checks found. */
export function buildUpgradePlan(inputs: UpgradePlanInputs): UpgradePlan {
  const steps = [
    packagesStep(inputs),
    databaseStep(inputs),
    pagesStep(inputs),
    filesStep(inputs),
    deprecationsStep(inputs),
  ];
  return {
    from: inputs.installedVersion,
    to: inputs.cliVersion,
    steps,
    todo: steps.filter((step) => step.status === "todo").length,
  };
}

const MARK: Record<UpgradeStep["status"], string> = {
  done: "✓",
  todo: "→",
  unknown: "?",
};

/** The plan as text. */
export function formatUpgradePlan(plan: UpgradePlan): string {
  const lines: string[] = [
    plan.from && plan.from !== plan.to
      ? `Upgrade plan: ${plan.from} → ${plan.to}`
      : `Upgrade plan for ${plan.to}`,
    "",
  ];
  plan.steps.forEach((step, index) => {
    lines.push(`${MARK[step.status]} ${index + 1}. ${step.title}`);
    for (const line of step.lines) lines.push(`     ${line}`);
    if (step.run && step.status !== "done") lines.push(`     $ ${step.run}`);
    lines.push("");
  });
  lines.push(
    plan.todo === 0
      ? "Nothing to do."
      : `${plan.todo} step(s) to do, in this order. Nothing was changed.`,
    `The guide, with what each release changed: ${GUIDE}`
  );
  if (plan.todo === 0)
    lines.splice(lines.length - 1, 0, "Nothing was changed.");
  return lines.join("\n");
}
