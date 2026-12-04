/**
 * `intelligo upgrade`: the whole plan for a version step, in the order
 * it is done, from what the other checks already know. It changes
 * nothing.
 */

import { describe, expect, it } from "vitest";

import {
  buildUpgradePlan,
  formatUpgradePlan,
  type UpgradePlanInputs,
} from "./upgrade-plan.js";

const upToDate: UpgradePlanInputs = {
  cliVersion: "1.3.0",
  installedVersion: "1.3.0",
  versionChecks: [],
  migrations: { state: "up_to_date", pending: [] },
  pages: { version: "1.3.0", items: ["chat"], entries: [] },
  files: { installedVersion: {}, templateVersion: {}, items: [] },
  deprecations: [],
};

const step = (inputs: Partial<UpgradePlanInputs>, key: string) =>
  buildUpgradePlan({ ...upToDate, ...inputs }).steps.find(
    (candidate) => candidate.key === key
  )!;

describe("buildUpgradePlan", () => {
  it("has the five steps in the order an upgrade is done", () => {
    expect(buildUpgradePlan(upToDate).steps.map((s) => s.key)).toEqual([
      "packages",
      "database",
      "pages",
      "files",
      "deprecations",
    ]);
  });

  it("has nothing to do for an app that is where the CLI is", () => {
    const plan = buildUpgradePlan(upToDate);
    expect(plan).toMatchObject({ from: "1.3.0", to: "1.3.0", todo: 0 });
    expect(plan.steps.every((s) => s.status === "done")).toBe(true);
  });

  it("says to move every package together when the app is behind the CLI", () => {
    const packages = step({ installedVersion: "1.2.4" }, "packages");
    expect(packages.status).toBe("todo");
    expect(packages.lines.join(" ")).toContain("1.2.4");
    expect(packages.lines.join(" ")).toContain("1.3.0");
    expect(packages.run).toContain("@1.3.0");
  });

  it("carries a version mismatch the version check found", () => {
    const packages = step(
      {
        versionChecks: [
          {
            name: "versions",
            status: "error",
            detail: "@intelligo-dev/chat is 1.2.4, core is 1.3.0",
          },
          { name: "versions:core", status: "ok", detail: "one copy" },
        ],
      },
      "packages"
    );
    expect(packages.status).toBe("todo");
    expect(packages.lines).toContain(
      "@intelligo-dev/chat is 1.2.4, core is 1.3.0"
    );
    expect(packages.lines.join(" ")).not.toContain("one copy");
  });

  it("does not know the packages' version when core is not installed", () => {
    expect(step({ installedVersion: null }, "packages").status).toBe("unknown");
  });

  it("lists the migrations a deploy would run against an older schema", () => {
    const database = step(
      {
        migrations: {
          state: "pending",
          pending: ["0017_run_payer", "0018_message_stop_reason"],
        },
      },
      "database"
    );
    expect(database.status).toBe("todo");
    expect(database.lines.join(" ")).toContain("0017_run_payer");
    expect(database.lines.join(" ")).toContain("0018_message_stop_reason");
    expect(database.run).toBe("intelligo migrate");
  });

  it("sends a database it cannot simply migrate to the check that explains it", () => {
    for (const state of ["ahead", "unmanaged", "legacy", "fresh"] as const) {
      const database = step({ migrations: { state, pending: [] } }, "database");
      expect(database.status, state).toBe("todo");
      expect(database.run, state).toBe(
        state === "fresh" ? "intelligo migrate" : "intelligo migrate --check"
      );
    }
  });

  it("does not know the database's state without one to ask", () => {
    const database = step({ migrations: null }, "database");
    expect(database.status).toBe("unknown");
    expect(database.lines.join(" ")).toContain("DATABASE_URL");
  });

  it("counts the installed pages a sync would change, and names what needs a decision", () => {
    const pages = step(
      {
        pages: {
          version: "1.3.0",
          items: ["chat"],
          entries: [
            { item: "chat", path: "a.tsx", state: "outdated" },
            { item: "chat", path: "b.tsx", state: "outdated" },
            { item: "chat", path: "c.tsx", state: "missing" },
            { item: "chat", path: "d.tsx", state: "edited" },
            { item: "chat", path: "e.tsx", state: "current" },
            { item: "chat", path: "lib/seam.ts", state: "seam" },
            { item: "chat", path: "lib/other.ts", state: "seam-changed" },
          ],
        },
      },
      "pages"
    );
    expect(pages.status).toBe("todo");
    const text = pages.lines.join("\n");
    expect(text).toContain("3");
    // A file edited by hand is not replaced without a decision.
    expect(text).toContain("d.tsx");
    // A seam whose shipped default changed is the app's to read.
    expect(text).toContain("lib/other.ts");
    expect(text).not.toContain("e.tsx");
    expect(pages.run).toBe("intelligo sync");
  });

  it("has no page step to do when every installed file is current or the app's own", () => {
    const pages = step(
      {
        pages: {
          version: "1.3.0",
          items: ["chat"],
          entries: [
            { item: "chat", path: "e.tsx", state: "current" },
            { item: "chat", path: "lib/seam.ts", state: "seam" },
            { item: "chat", path: "f.tsx", state: "owned" },
          ],
        },
      },
      "pages"
    );
    expect(pages.status).toBe("done");
  });

  it("does not know the pages' state without a registry to compare with", () => {
    expect(step({ pages: null }, "pages").status).toBe("unknown");
  });

  it("separates the scaffold files that are safe to regenerate from the ones to merge", () => {
    const files = step(
      {
        files: {
          installedVersion: { "app-scaffold": "1.29.0" },
          templateVersion: { "app-scaffold": "1.33.0" },
          items: [
            { feature: "app-scaffold", path: "proxy.ts", state: "outdated" },
            {
              feature: "app-scaffold",
              path: "next.config.mjs",
              state: "conflict",
            },
            { feature: "app-scaffold", path: "lib/added.ts", state: "new" },
            {
              feature: "app-scaffold",
              path: "lib/mine.ts",
              state: "customized",
            },
            { feature: "app-scaffold", path: "lib/same.ts", state: "current" },
          ],
        },
      },
      "files"
    );
    expect(files.status).toBe("todo");
    const text = files.lines.join("\n");
    expect(text).toContain("app-scaffold: 1.29.0 → 1.33.0");
    expect(text).toContain("proxy.ts");
    expect(text).toContain("intelligo upgrade --diff next.config.mjs");
    expect(text).toContain("lib/added.ts");
    expect(text).not.toContain("lib/mine.ts");
    expect(text).not.toContain("lib/same.ts");
  });

  it("lists the deprecated API still in use, which does not block the upgrade", () => {
    const deprecations = step(
      {
        deprecations: [
          {
            name: "deprecated:INTELLIGO_DEP0001",
            status: "warn",
            detail: "`checkQuota` goes in 2.0.0",
          },
        ],
      },
      "deprecations"
    );
    expect(deprecations.status).toBe("todo");
    expect(deprecations.lines).toEqual(["`checkQuota` goes in 2.0.0"]);
  });

  it("counts what is left to do", () => {
    const plan = buildUpgradePlan({
      ...upToDate,
      installedVersion: "1.2.4",
      migrations: { state: "pending", pending: ["0017_run_payer"] },
    });
    expect(plan.todo).toBe(2);
    expect(plan.from).toBe("1.2.4");
  });
});

describe("formatUpgradePlan", () => {
  it("numbers the steps, marks each, and shows what to run", () => {
    const text = formatUpgradePlan(
      buildUpgradePlan({
        ...upToDate,
        installedVersion: "1.2.4",
        migrations: null,
      })
    );
    expect(text).toContain("1.2.4 → 1.3.0");
    expect(text).toMatch(/1\. Packages/);
    expect(text).toMatch(/2\. Database/);
    expect(text).toMatch(/5\. Deprecations/);
    expect(text).toContain("$ ");
    expect(text).toContain("https://intelligo.dev/docs/guides/upgrading");
    // Nothing was changed, and it says so.
    expect(text.toLowerCase()).toContain("nothing was changed");
  });

  it("says so when there is nothing to do", () => {
    expect(formatUpgradePlan(buildUpgradePlan(upToDate))).toContain(
      "Nothing to do"
    );
  });
});
