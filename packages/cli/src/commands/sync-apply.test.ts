/**
 * syncApply around the install: a stand-in `shadcn` replaces the seam
 * and a file of shadcn's own, the way `shadcn add --overwrite` does,
 * and the app's copies must survive.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hashContents, readManifest, writeManifest } from "../manifest.js";
import { syncApply, type SyncContext } from "./sync.js";
import { RESTORE_DIR, onInterrupt } from "./sync-guard.js";

let root: string;
let context: SyncContext;
const lines: string[] = [];
const log = (line: string) => lines.push(line);

const write = (base: string, rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
  writeFileSync(path.join(base, rel), content);
};
const read = (rel: string) =>
  readFileSync(path.join(context.appRoot, rel), "utf8");

/** A `shadcn` that writes each file given, whatever it is asked to add. */
function fakeShadcn(
  files: Record<string, string>,
  exitCode = 0,
  installedIn = context.appRoot
) {
  const writes = Object.entries(files)
    .map(
      ([file, content]) =>
        `mkdir -p "$(dirname '${file}')" && printf '%s' '${content}' > '${file}'`
    )
    .join("\n");
  write(
    installedIn,
    "node_modules/.bin/shadcn",
    `#!/bin/sh\n${writes}\nexit ${exitCode}\n`
  );
  chmodSync(path.join(installedIn, "node_modules/.bin/shadcn"), 0o755);
}

beforeEach(() => {
  lines.length = 0;
  root = mkdtempSync(path.join(tmpdir(), "intelligo-sync-apply-"));
  const registryDir = path.join(root, "r");
  const appRoot = path.join(root, "app");
  write(
    registryDir,
    "usage.json",
    JSON.stringify({
      name: "usage",
      type: "registry:block",
      registryDependencies: ["card"],
      files: [
        {
          path: "base/app/usage/page.tsx",
          type: "registry:block",
          target: "app/usage/page.tsx",
          content: "export default 1;\n",
        },
        {
          path: "base/lib/usage-config.ts",
          type: "registry:block",
          target: "lib/usage-config.ts",
          content: "export const shipped = 1;\n",
        },
      ],
    })
  );
  mkdirSync(appRoot, { recursive: true });
  write(appRoot, "components.json", JSON.stringify({ aliases: {} }));
  write(appRoot, "lib/usage-config.ts", "export const mine = 1;\n");
  write(appRoot, "components/ui/card.tsx", "export const MyCard = 1;\n");
  context = {
    appRoot,
    registryDir,
    frameworkVersion: "1.0.0-test",
    requires: {
      scaffold: [],
      seams: { "lib/usage-config.ts": "usage copy" },
      items: { usage: { marker: "app/usage/page.tsx" } },
    },
  };
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32")("syncApply", () => {
  it("runs the shadcn a workspace hoisted to its root", async () => {
    fakeShadcn(
      {
        "app/usage/page.tsx": "export default 1;\n",
        "lib/usage-config.ts": "export const shipped = 1;\n",
      },
      0,
      root
    );

    expect(await syncApply(["usage"], context, { log })).toBe(0);
    expect(read("app/usage/page.tsx")).toBe("export default 1;\n");
  });

  it("backs up a file of shadcn's own the install replaced, and keeps the seam", async () => {
    fakeShadcn({
      "app/usage/page.tsx": "export default 1;\n",
      "lib/usage-config.ts": "export const shipped = 1;\n",
      "components/ui/card.tsx": "export const Card = 1;\n",
    });

    await syncApply(["usage"], context, { log });

    expect(read("lib/usage-config.ts")).toBe("export const mine = 1;\n");
    expect(read("components/ui/card.tsx")).toBe("export const Card = 1;\n");
    const backups = path.join(context.appRoot, ".intelligo/backup");
    const [stamp] = readdirSync(backups);
    expect(
      readFileSync(path.join(backups, stamp!, "components/ui/card.tsx"), "utf8")
    ).toBe("export const MyCard = 1;\n");
    expect(lines.join("\n")).toContain("components/ui/card.tsx");
    expect(existsSync(path.join(context.appRoot, RESTORE_DIR))).toBe(false);
  });

  it("keeps a page the manifest names as owned, without --force, and records the registry's version", async () => {
    const mine = "export default 'mine';\n";
    const shipped = "export default 1;\n";
    write(context.appRoot, "app/usage/page.tsx", mine);
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-old",
        items: ["usage"],
        files: { "app/usage/page.tsx": hashContents("export default 0;\n") },
        owned: { "app/usage/page.tsx": "our own usage page" },
      },
    });
    fakeShadcn({
      "app/usage/page.tsx": shipped,
      "lib/usage-config.ts": "export const shipped = 1;\n",
    });

    expect(await syncApply(["usage"], context, { log })).toBe(0);

    expect(read("app/usage/page.tsx")).toBe(mine);
    const registry = readManifest(context.appRoot)?.registry;
    expect(registry?.owned).toEqual({
      "app/usage/page.tsx": "our own usage page",
    });
    expect(registry?.files["app/usage/page.tsx"]).toBe(hashContents(shipped));
  });

  describe("the stylesheet", () => {
    const CSS = "app/globals.css";
    const brand = ":root {\n  --primary: red;\n  --radius: 1rem;\n}\n";
    const grey =
      ":root {\n  --primary: grey;\n  --radius: 1rem;\n  --new: 1;\n}\n";
    const install = () =>
      fakeShadcn({
        "app/usage/page.tsx": "export default 1;\n",
        "lib/usage-config.ts": "export const shipped = 1;\n",
        [CSS]: grey,
      });

    beforeEach(() => {
      write(
        context.appRoot,
        "components.json",
        JSON.stringify({ aliases: {}, tailwind: { css: CSS } })
      );
      write(context.appRoot, CSS, brand);
    });

    it("copies the app's aside and names the tokens the install changed", async () => {
      install();

      await syncApply(["usage"], context, { log });

      expect(read(CSS)).toBe(grey);
      const backups = path.join(context.appRoot, ".intelligo/backup");
      const [stamp] = readdirSync(backups);
      expect(readFileSync(path.join(backups, stamp!, CSS), "utf8")).toBe(brand);
      const said = lines.join("\n");
      expect(said).toContain("1 token value(s)");
      expect(said).toContain("--primary");
      expect(said).not.toContain("--radius");
      expect(said).toContain("registry.owned");
    });

    it("keeps the app's when the manifest names it as owned", async () => {
      writeManifest(context.appRoot, {
        schemaVersion: 1,
        frameworkVersion: "1.0.0-test",
        features: {},
        registry: {
          version: "1.0.0-test",
          items: ["usage"],
          files: {},
          owned: { [CSS]: "the product's brand tokens" },
        },
      });
      install();

      await syncApply(["usage"], context, { log });

      expect(read(CSS)).toBe(brand);
      expect(lines.join("\n")).not.toContain("token value(s)");
      expect(readManifest(context.appRoot)?.registry?.owned).toEqual({
        [CSS]: "the product's brand tokens",
      });
    });

    it("names the tokens the registry's stylesheet has that an owned one lacks", async () => {
      writeManifest(context.appRoot, {
        schemaVersion: 1,
        frameworkVersion: "1.0.0-test",
        features: {},
        registry: {
          version: "1.0.0-test",
          items: ["usage"],
          files: {},
          owned: { [CSS]: "the product's brand tokens" },
        },
      });
      install();

      await syncApply(["usage"], context, { log });

      // The app's file is kept, and the token a component may now use
      // is named rather than lost without a word.
      expect(read(CSS)).toBe(brand);
      const said = lines.join("\n");
      expect(said).toContain("--new");
      expect(said).toContain("lacks 1 token(s)");
      // A value the app chose differently is its own, and not reported.
      expect(said).not.toContain("--primary");
    });

    it("says nothing when an owned stylesheet has every token the registry writes", async () => {
      write(
        context.appRoot,
        CSS,
        ":root {\n  --primary: red;\n  --radius: 1rem;\n  --new: 2;\n}\n"
      );
      writeManifest(context.appRoot, {
        schemaVersion: 1,
        frameworkVersion: "1.0.0-test",
        features: {},
        registry: {
          version: "1.0.0-test",
          items: ["usage"],
          files: {},
          owned: { [CSS]: "the product's brand tokens" },
        },
      });
      install();

      await syncApply(["usage"], context, { log });

      expect(lines.join("\n")).not.toContain("token(s)");
    });
  });

  it("keeps a manifest field it does not know through a sync", async () => {
    writeManifest(context.appRoot, {
      schemaVersion: 1,
      frameworkVersion: "1.0.0-test",
      features: {},
      registry: {
        version: "1.0.0-old",
        items: ["usage"],
        files: {},
        // What a later release of the CLI may write.
        ...({ later: { kept: true } } as object),
      },
    });
    fakeShadcn({
      "app/usage/page.tsx": "export default 1;\n",
      "lib/usage-config.ts": "export const shipped = 1;\n",
    });

    await syncApply(["usage"], context, { log });

    const registry = readManifest(context.appRoot)?.registry as
      Record<string, unknown> | undefined;
    expect(registry?.later).toEqual({ kept: true });
    expect(registry?.version).toBe("1.0.0-test");
  });

  it("puts the seam back when the install fails part-way", async () => {
    fakeShadcn({ "lib/usage-config.ts": "export const shipped = 1;\n" }, 1);

    expect(await syncApply(["usage"], context, { log })).toBe(1);

    expect(read("lib/usage-config.ts")).toBe("export const mine = 1;\n");
    expect(existsSync(path.join(context.appRoot, RESTORE_DIR))).toBe(false);
  });

  it("refuses to run over what an unfinished sync left behind", async () => {
    fakeShadcn({ "lib/usage-config.ts": "export const shipped = 1;\n" });
    write(
      context.appRoot,
      path.join(RESTORE_DIR, "lib/usage-config.ts"),
      "export const mine = 1;\n"
    );

    expect(await syncApply(["usage"], context, { log })).toBe(1);

    expect(lines.join("\n")).toContain("lib/usage-config.ts");
    expect(existsSync(path.join(context.appRoot, "app/usage/page.tsx"))).toBe(
      false
    );
  });
});

describe("onInterrupt", () => {
  it("restores and exits on SIGINT, and stops listening once disposed", () => {
    const restore = vi.fn();
    const exit = vi.fn();
    const before = process.listenerCount("SIGINT");

    const dispose = onInterrupt(restore, exit);
    process.emit("SIGINT", "SIGINT");

    expect(restore).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(130);
    expect(process.listenerCount("SIGINT")).toBe(before);
    dispose();
  });
});
