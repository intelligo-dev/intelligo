/**
 * sync tests — selection, order, the message merge and the check's
 * states, over a registry and an app built in a temporary directory.
 * Installing is shadcn's job and is exercised by the reference app's
 * regeneration, not here.
 */

import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hashContents, readManifest, writeManifest } from "../manifest.js";
import {
  appLocales,
  formatSyncReport,
  installOrder,
  mergeMessages,
  missingMessageKeys,
  scaffoldHandover,
  selectItems,
  syncCheck,
  syncCheckExitCode,
  type SyncContext,
} from "./sync.js";
import {
  formatRemoveResult,
  removeItem,
  syncDiff,
} from "./sync-maintenance.js";
import { backUp } from "./backup.js";

let root: string;
let context: SyncContext;

const write = (base: string, rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
  writeFileSync(path.join(base, rel), content);
};

const item = (
  name: string,
  type: string,
  files: { target: string; content: string }[],
  deps: string[] = []
) =>
  JSON.stringify({
    name,
    type,
    registryDependencies: deps,
    files: files.map((f) => ({ path: `base/${f.target}`, type, ...f })),
  });

const PAGE = "/** A page. */\nexport default function Page() {}\n";

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "intelligo-sync-"));
  const registryDir = path.join(root, "r");
  const appRoot = path.join(root, "app");
  write(registryDir, "intelligo.json", item("intelligo", "registry:base", []));
  write(
    registryDir,
    "button.json",
    item("button", "registry:ui", [
      {
        target: "components/ui/button.tsx",
        content: "export const Button = 1;\n",
      },
    ])
  );
  write(
    registryDir,
    "route-error.json",
    item("route-error", "registry:block", [
      { target: "app/error.tsx", content: "export default 1;\n" },
    ])
  );
  write(
    registryDir,
    "usage.json",
    item(
      "usage",
      "registry:block",
      [
        { target: "app/usage/page.tsx", content: PAGE },
        { target: "lib/usage-config.ts", content: "export const x = 1;\n" },
        {
          target: "messages/en/usage.json",
          content: JSON.stringify({ title: "Usage", empty: { title: "None" } }),
        },
      ],
      ["@intelligo/button", "skeleton"]
    )
  );
  mkdirSync(appRoot, { recursive: true });
  context = {
    appRoot,
    registryDir,
    frameworkVersion: "1.0.0-test",
    requires: {
      scaffold: [],
      seams: { "lib/usage-config.ts": "usage copy" },
      items: {
        "route-error": { marker: "app/error.tsx" },
        usage: { marker: "app/usage/page.tsx", items: ["route-error"] },
      },
    },
  };
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("selectItems", () => {
  it("takes named items, and refuses unknown ones", () => {
    expect(selectItems(["usage"], context)).toEqual({
      ok: true,
      items: ["usage"],
    });
    const bad = selectItems(["usage", "nope"], context);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toContain("nope");
  });

  it("falls back to the manifest, and never guesses from marker files", () => {
    write(context.appRoot, "app/usage/page.tsx", PAGE);
    const none = selectItems([], context);
    expect(none.ok).toBe(false);
    expect(!none.ok && none.message).toContain(
      "intelligo sync intelligo usage"
    );

    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: { version: "1.0.0-test", items: ["usage"], files: {} },
    });
    expect(selectItems([], context)).toEqual({ ok: true, items: ["usage"] });
  });
});

describe("installOrder", () => {
  it("puts the base first and each block after the blocks it imports", () => {
    expect(installOrder(["usage", "intelligo"], context.requires)).toEqual([
      "intelligo",
      "route-error",
      "usage",
    ]);
  });
});

describe("messages", () => {
  it("lists the registry keys an app's copy lacks", () => {
    expect(
      missingMessageKeys(
        { a: "A", b: { c: "C", d: "D" } },
        { a: "mine", b: { c: "mine" } }
      )
    ).toEqual(["b.d"]);
  });

  it("merges the registry's keys under the app's values and keeps the app's extras", () => {
    expect(
      mergeMessages(
        { a: "A", b: { c: "C", d: "D" } },
        { a: "mine", b: { c: "mine" }, own: "kept" }
      )
    ).toEqual({ a: "mine", b: { c: "mine", d: "D" }, own: "kept" });
  });
});

describe("syncCheck", () => {
  const states = () =>
    Object.fromEntries(
      syncCheck(["usage"], context).entries.map((e) => [e.path, e.state])
    );

  it("covers the item's Intelligo components, not shadcn's own", () => {
    const report = syncCheck(["usage"], context);
    expect(report.items).toEqual(["button", "usage"]);
    expect(report.entries.map((e) => e.path)).toContain(
      "components/ui/button.tsx"
    );
  });

  it("reports missing files, and passes once everything is the registry's", () => {
    expect(states()["app/usage/page.tsx"]).toBe("missing");
    expect(syncCheckExitCode(syncCheck(["usage"], context))).toBe(1);

    // shadcn drops a file's opening comment; that is not drift.
    write(
      context.appRoot,
      "app/usage/page.tsx",
      "export default function Page() {}\n"
    );
    write(
      context.appRoot,
      "components/ui/button.tsx",
      "export const Button = 1;\n"
    );
    write(context.appRoot, "lib/usage-config.ts", "export const x = 'mine';\n");
    write(
      context.appRoot,
      "messages/en/usage.json",
      JSON.stringify({ title: "Mine", empty: { title: "Mine" }, extra: "x" })
    );
    expect(states()).toEqual({
      "app/usage/page.tsx": "current",
      "components/ui/button.tsx": "current",
      "lib/usage-config.ts": "seam",
      "messages/en/usage.json": "current",
    });
    expect(syncCheckExitCode(syncCheck(["usage"], context))).toBe(0);
  });

  it("says when a seam's shipped default changed, and shows the change", () => {
    write(context.appRoot, "app/usage/page.tsx", PAGE);
    write(context.appRoot, "lib/usage-config.ts", "export const x = 'mine';\n");
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-old",
        items: ["usage"],
        files: {},
        seams: { "lib/usage-config.ts": hashContents("export const x = 0;\n") },
      },
    });

    expect(states()["lib/usage-config.ts"]).toBe("seam-changed");
    const report = syncCheck(["usage"], context);
    // Reported, not failed: the app's copy is still its own.
    const seamOnly = {
      ...report,
      entries: report.entries.filter((e) => e.state === "seam-changed"),
    };
    expect(syncCheckExitCode(seamOnly)).toBe(0);
    expect(formatSyncReport(report)).toContain("sync --diff");

    const diff = syncDiff("lib/usage-config.ts", ["usage"], context)!;
    expect(diff).toContain("- export const x = 'mine';");
    expect(diff).toContain("+ export const x = 1;");
    // The path as a shell completes it, or as Windows writes it.
    expect(syncDiff("./lib/usage-config.ts", ["usage"], context)).toBe(diff);
    expect(syncDiff("lib\\usage-config.ts", ["usage"], context)).toBe(diff);
    expect(syncDiff("lib/nowhere.ts", ["usage"], context)).toBeNull();
  });

  it("leaves a seam whose default it has not seen change as a seam", () => {
    write(context.appRoot, "app/usage/page.tsx", PAGE);
    write(context.appRoot, "lib/usage-config.ts", "export const x = 'mine';\n");
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-test",
        items: ["usage"],
        files: {},
        seams: { "lib/usage-config.ts": hashContents("export const x = 1;\n") },
      },
    });
    expect(states()["lib/usage-config.ts"]).toBe("seam");
  });

  it("tells an edit from a newer registry by the recorded hash", () => {
    const old = "export const Button = 0;\n";
    write(context.appRoot, "components/ui/button.tsx", old);
    expect(states()["components/ui/button.tsx"]).toBe("differs");

    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-old",
        items: ["usage"],
        files: { "components/ui/button.tsx": hashContents(old) },
      },
    });
    expect(states()["components/ui/button.tsx"]).toBe("outdated");

    write(
      context.appRoot,
      "components/ui/button.tsx",
      "export const Button = 2;\n"
    );
    expect(states()["components/ui/button.tsx"]).toBe("edited");
  });

  it("says when an owned entry names nothing the registry ships, without failing", () => {
    write(
      context.appRoot,
      "components/ui/button.tsx",
      "export const Button = 1;\n"
    );
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-test",
        items: ["usage"],
        files: {},
        owned: {
          // A slip of the keyboard: sync would replace the real file.
          "components/ui/buton.tsx": "a taller button",
        },
      },
    });

    const report = syncCheck(["usage"], context);
    const unmatched = report.entries.filter(
      (e) => e.state === "owned-unmatched"
    );
    expect(unmatched.map((e) => e.path)).toEqual(["components/ui/buton.tsx"]);
    expect(syncCheckExitCode({ ...report, entries: unmatched })).toBe(0);
    const text = formatSyncReport(report);
    expect(text).toContain("owned-unmatched");
    expect(text).toContain("components/ui/buton.tsx");
  });

  it("tells a failing check about owning a file, the third way on", () => {
    write(
      context.appRoot,
      "components/ui/button.tsx",
      "export const Button = 2;\n"
    );
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-old",
        items: ["usage"],
        files: { "components/ui/button.tsx": hashContents("other\n") },
      },
    });
    expect(formatSyncReport(syncCheck(["usage"], context))).toContain(
      "registry.owned"
    );
  });

  it("passes a file the manifest names as owned, and says when its registry version moves", () => {
    const shipped = "export const Button = 1;\n";
    const mine = "export const Button = 'mine';\n";
    write(context.appRoot, "components/ui/button.tsx", mine);
    const manifest = (recordedAs: string) =>
      writeManifest(context.appRoot, {
        schemaVersion: 1,
        frameworkVersion: "1.0.0-test",
        features: {},
        registry: {
          version: "1.0.0-test",
          items: ["usage"],
          files: { "components/ui/button.tsx": hashContents(recordedAs) },
          owned: { "components/ui/button.tsx": "a taller button, upstream #1" },
        },
      });

    // The last sync saw the registry's version as it ships now.
    manifest(shipped);
    expect(states()["components/ui/button.tsx"]).toBe("owned");
    const owned = syncCheck(["usage"], context);
    expect(
      owned.entries.filter((e) => e.path === "components/ui/button.tsx")
    ).toEqual([
      { item: "button", path: "components/ui/button.tsx", state: "owned" },
    ]);

    // It saw an older one: the registry has changed the file since.
    manifest("export const Button = 0;\n");
    expect(states()["components/ui/button.tsx"]).toBe("owned-changed");
    expect(formatSyncReport(syncCheck(["usage"], context))).toContain(
      "owned-changed"
    );

    // Neither state fails the check on its own.
    const failing = syncCheck(["usage"], context).entries.filter(
      (e) => e.path === "components/ui/button.tsx"
    );
    expect(
      syncCheckExitCode({ version: "x", items: [], entries: failing })
    ).toBe(0);
  });

  it("replaces a file the scaffold wrote and nobody edited, so a later sync needs no --force", () => {
    // `create --no-install`, or an install that failed: the scaffold's
    // files are on disk and recorded, and no sync has run.
    const scaffolded = "export const Button = 0;\n";
    write(context.appRoot, "components/ui/button.tsx", scaffolded);
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {
        "app-scaffold": {
          templateVersion: "1.0.0",
          files: [
            {
              path: "components/ui/button.tsx",
              hash: hashContents(scaffolded),
            },
          ],
        },
      },
      registry: { version: "1.0.0-test", items: ["usage"], files: {} },
    });
    expect(states()["components/ui/button.tsx"]).toBe("outdated");

    write(
      context.appRoot,
      "components/ui/button.tsx",
      "export const Button = 2;\n"
    );
    expect(states()["components/ui/button.tsx"]).toBe("differs");
  });

  it("reports a message file missing registry keys", () => {
    write(
      context.appRoot,
      "messages/en/usage.json",
      JSON.stringify({ title: "Mine" })
    );
    const entry = syncCheck(["usage"], context).entries.find(
      (e) => e.path === "messages/en/usage.json"
    )!;
    expect(entry.state).toBe("messages-behind");
    expect(entry.missingKeys).toEqual(["empty"]);
  });
});

describe("other locales", () => {
  const routing = (locales: string) =>
    write(
      context.appRoot,
      "i18n/routing.ts",
      `export const routing = defineRouting({\n  locales: [${locales}],\n  defaultLocale: "en",\n});\n`
    );
  const english = () =>
    write(
      context.appRoot,
      "messages/en/usage.json",
      JSON.stringify({
        title: "Usage",
        empty: { title: "None" },
        product: "Ours",
      })
    );
  const entry = (rel: string) =>
    syncCheck(["usage"], context).entries.find((e) => e.path === rel);

  it("reads the app's locales, English alone without a routing file", () => {
    expect(appLocales(context.appRoot)).toEqual(["en"]);
    routing(`"en", 'mn'`);
    expect(appLocales(context.appRoot)).toEqual(["en", "mn"]);
  });

  it("checks nothing extra for an English-only app", () => {
    english();
    expect(entry("messages/mn/usage.json")).toBeUndefined();
  });

  it("reports a locale missing keys the English file on disk has, product keys included", () => {
    routing(`"en", "mn"`);
    english();
    write(
      context.appRoot,
      "messages/mn/usage.json",
      JSON.stringify({ title: "Хэрэглээ" })
    );

    const mn = entry("messages/mn/usage.json")!;
    expect(mn.state).toBe("locale-behind");
    expect(mn.missingKeys).toEqual(["empty", "product"]);
    expect(syncCheckExitCode(syncCheck(["usage"], context))).toBe(1);
    expect(formatSyncReport(syncCheck(["usage"], context))).toContain(
      "locale-behind (lacks keys the app's English copy has"
    );
  });

  it("reports a locale with no file at all, and passes a complete one", () => {
    routing(`"en", "mn"`);
    english();
    expect(entry("messages/mn/usage.json")).toMatchObject({
      state: "locale-behind",
      missingKeys: ["title", "empty", "product"],
    });

    write(
      context.appRoot,
      "messages/mn/usage.json",
      JSON.stringify({ title: "Х", empty: { title: "Х" }, product: "Х" })
    );
    expect(entry("messages/mn/usage.json")!.state).toBe("current");
  });
});

describe("scaffoldHandover", () => {
  const scaffold = [
    "package.json",
    "components.json",
    "app/globals.css",
    "components/shell/theme-provider.tsx",
    "lib/utils.ts",
    "lib/usage-config.ts",
    "lib/plans.ts",
  ];

  it("hands the registry what an item ships, the stylesheet and what the install changed", () => {
    expect(
      scaffoldHandover({
        scaffold,
        changed: new Set(["lib/utils.ts", "package.json", "components.json"]),
        shipped: new Set([
          "components/shell/theme-provider.tsx",
          "lib/usage-config.ts",
        ]),
        seams: context.requires.seams!,
        css: "app/globals.css",
      })
    ).toEqual([
      "app/globals.css",
      "components/shell/theme-provider.tsx",
      "lib/utils.ts",
    ]);
  });

  it("keeps the stylesheet when the base was not installed", () => {
    expect(
      scaffoldHandover({
        scaffold,
        changed: new Set(),
        shipped: new Set(),
        seams: {},
        css: null,
      })
    ).toEqual([]);
  });
});

describe("orphaned files, backups and removal", () => {
  const keep = (items: string[], files: Record<string, string> = {}) =>
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: { version: "1.0.0-test", items, files },
    });

  it("reports a recorded file no kept item ships any more", () => {
    write(context.appRoot, "app/old/page.tsx", "export default 0;\n");
    keep(["usage"], { "app/old/page.tsx": "x" });
    const report = syncCheck(["usage"], context);
    expect(report.entries).toContainEqual({
      item: "",
      path: "app/old/page.tsx",
      state: "orphaned",
    });
  });

  it("copies files under .intelligo/backup before they are replaced", () => {
    write(context.appRoot, "lib/a.ts", "mine\n");
    const dir = backUp(context.appRoot, ["lib/a.ts", "lib/gone.ts"]);
    expect(dir).toMatch(/^\.intelligo\/backup\//);
    expect(
      readFileSync(path.join(context.appRoot, dir, "lib/a.ts"), "utf8")
    ).toBe("mine\n");
  });

  describe("an item the manifest records and this registry does not ship", () => {
    beforeEach(() => {
      write(context.appRoot, "app/usage/page.tsx", PAGE);
      write(context.appRoot, "app/retired/page.tsx", "export default 1;\n");
      keep(["usage", "retired"], { "app/usage/page.tsx": "x" });
    });

    it("is left out of a sync, and named", () => {
      const selection = selectItems([], context);

      expect(selection).toEqual({
        ok: true,
        items: ["usage"],
        gone: ["retired"],
      });
      expect(() => syncCheck(["usage"], context)).not.toThrow();
    });

    it("does not stop another item from being removed", () => {
      expect(removeItem("usage", context)).toMatchObject({
        status: "removed",
      });
    });

    it("is forgotten by remove, with its files left as the app's", () => {
      const result = removeItem("retired", context);

      expect(result).toEqual({ status: "forgotten" });
      expect(readManifest(context.appRoot)?.registry?.items).toEqual(["usage"]);
      expect(
        existsSync(path.join(context.appRoot, "app/retired/page.tsx"))
      ).toBe(true);
      expect(formatRemoveResult("retired", result)).toContain(
        "does not ship retired"
      );
    });
  });

  it("removes an item's own files, keeps its seams and what others ship", () => {
    write(context.appRoot, "app/usage/page.tsx", PAGE);
    write(context.appRoot, "lib/usage-config.ts", "mine\n");
    write(context.appRoot, "app/error.tsx", "export default 1;\n");
    keep(["route-error", "usage"], { "app/usage/page.tsx": "x" });

    const result = removeItem("usage", context);

    expect(result).toEqual({
      status: "removed",
      deleted: expect.arrayContaining(["app/usage/page.tsx"]),
      keptSeams: ["lib/usage-config.ts"],
    });
    expect(existsSync(path.join(context.appRoot, "app/usage/page.tsx"))).toBe(
      false
    );
    expect(existsSync(path.join(context.appRoot, "app/error.tsx"))).toBe(true);
    expect(removeItem("usage", context)).toEqual({ status: "not_installed" });
  });

  it("keeps a file the manifest names as owned when its item is removed", () => {
    write(context.appRoot, "app/usage/page.tsx", "mine\n");
    write(context.appRoot, "lib/usage-config.ts", "mine\n");
    write(context.appRoot, "app/error.tsx", "export default 1;\n");
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-test",
        items: ["route-error", "usage"],
        files: { "app/usage/page.tsx": "x" },
        owned: { "app/usage/page.tsx": "our own usage page" },
      },
    });

    const result = removeItem("usage", context);

    // The app took the file over: remove leaves it, as sync does.
    expect(result).toMatchObject({
      status: "removed",
      keptOwned: ["app/usage/page.tsx"],
    });
    expect(existsSync(path.join(context.appRoot, "app/usage/page.tsx"))).toBe(
      true
    );
    expect(formatRemoveResult("usage", result)).toContain("app/usage/page.tsx");
  });

  it("copies a page edited by hand under .intelligo/backup before removing it", () => {
    write(
      context.appRoot,
      "app/usage/page.tsx",
      "export default function Mine() {}\n"
    );
    write(context.appRoot, "app/error.tsx", "export default 1;\n");
    keep(["route-error", "usage"], {
      "app/usage/page.tsx": hashContents(PAGE.replace(/^\/\*\*.*\*\/\n/, "")),
    });

    const result = removeItem("usage", context);

    expect(result.status).toBe("removed");
    if (result.status !== "removed") return;
    expect(result.backedUp?.files).toEqual(["app/usage/page.tsx"]);
    expect(
      readFileSync(
        path.join(context.appRoot, result.backedUp!.dir, "app/usage/page.tsx"),
        "utf8"
      )
    ).toBe("export default function Mine() {}\n");
    expect(existsSync(path.join(context.appRoot, "app/usage/page.tsx"))).toBe(
      false
    );
  });

  it("as a dry run names what would go and deletes, backs up and forgets nothing", () => {
    write(
      context.appRoot,
      "app/usage/page.tsx",
      "export default function Mine() {}\n"
    );
    write(context.appRoot, "lib/usage-config.ts", "mine\n");
    write(context.appRoot, "app/error.tsx", "export default 1;\n");
    keep(["route-error", "usage"], {
      "app/usage/page.tsx": hashContents(PAGE.replace(/^\/\*\*.*\*\/\n/, "")),
    });

    const result = removeItem("usage", context, { dryRun: true });

    expect(result).toMatchObject({
      status: "removed",
      dryRun: true,
      deleted: expect.arrayContaining(["app/usage/page.tsx"]),
      keptSeams: ["lib/usage-config.ts"],
      backedUp: { files: ["app/usage/page.tsx"] },
    });
    expect(existsSync(path.join(context.appRoot, "app/usage/page.tsx"))).toBe(
      true
    );
    expect(existsSync(path.join(context.appRoot, ".intelligo/backup"))).toBe(
      false
    );
    expect(formatRemoveResult("usage", result)).toContain("Dry run");
    // Still kept in sync: the real run finds it.
    expect(removeItem("usage", context).status).toBe("removed");
  });

  it("refuses to remove an item another kept item needs", () => {
    keep(["route-error", "usage"]);
    expect(removeItem("route-error", context)).toEqual({
      status: "needed",
      by: ["usage"],
    });
  });
});
