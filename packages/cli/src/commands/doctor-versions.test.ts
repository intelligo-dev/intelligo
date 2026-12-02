/**
 * The framework's packages are released together and import each
 * other's internals: an app with two of them at different versions, or
 * with two copies of core, breaks in ways no error names (a registry
 * one copy filled and the other reads empty). Checked against real
 * directories, laid out as npm and as pnpm lay them out.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkPackageVersions } from "./doctor-versions.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function app(dependencies: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "doctor-versions-"));
  roots.push(root);
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "app", dependencies })
  );
  return root;
}

/** Writes a package's manifest under `nodeModules`, and returns its directory. */
function install(nodeModules: string, name: string, version: string): string {
  const dir = path.join(nodeModules, ...name.split("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, version })
  );
  return dir;
}

const DEPS = {
  "@intelligo-dev/core": "^1.3.0",
  "@intelligo-dev/auth": "^1.3.0",
  "@intelligo-dev/billing": "^1.3.0",
};

describe("checkPackageVersions", () => {
  it("says nothing of an app whose packages agree", () => {
    const root = app(DEPS);
    for (const name of Object.keys(DEPS)) {
      install(path.join(root, "node_modules"), name, "1.3.0");
    }

    expect(checkPackageVersions(root)).toEqual([]);
  });

  it("says nothing where there is nothing to read", () => {
    expect(checkPackageVersions("/nonexistent")).toEqual([]);
    // Declared, not installed: `doctor` has another check for that.
    expect(checkPackageVersions(app(DEPS))).toEqual([]);
    expect(checkPackageVersions(app({ next: "16.0.0" }))).toEqual([]);
  });

  it("names each package and its version when they differ", () => {
    const root = app(DEPS);
    const nodeModules = path.join(root, "node_modules");
    install(nodeModules, "@intelligo-dev/core", "1.3.0");
    install(nodeModules, "@intelligo-dev/auth", "1.3.0");
    install(nodeModules, "@intelligo-dev/billing", "1.2.4");

    const [result, ...rest] = checkPackageVersions(root);

    expect(rest).toEqual([]);
    expect(result).toMatchObject({ name: "versions", status: "error" });
    expect(result!.detail).toContain("@intelligo-dev/billing 1.2.4");
    expect(result!.detail).toContain("@intelligo-dev/core 1.3.0");
    expect(result!.detail).toMatch(/same version/);
  });

  it("finds a second copy of core nested under another package, as npm leaves one", () => {
    const root = app(DEPS);
    const nodeModules = path.join(root, "node_modules");
    install(nodeModules, "@intelligo-dev/core", "1.3.0");
    install(nodeModules, "@intelligo-dev/billing", "1.3.0");
    const auth = install(nodeModules, "@intelligo-dev/auth", "1.3.0");
    // Same version, a second copy all the same: its registries are its own.
    install(path.join(auth, "node_modules"), "@intelligo-dev/core", "1.3.0");

    const results = checkPackageVersions(root);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: "versions", status: "error" });
    expect(results[0]!.detail).toMatch(/2 copies of @intelligo-dev\/core/);
    expect(results[0]!.detail).toContain("@intelligo-dev/auth");
  });

  it("reads a pnpm layout as one copy when every package links to the same core", () => {
    const root = app(DEPS);
    const store = path.join(root, "node_modules", ".pnpm");
    const dirs: Record<string, string> = {};
    for (const name of Object.keys(DEPS)) {
      const slot = path.join(store, `${name.replace("/", "+")}@1.3.0`);
      dirs[name] = install(path.join(slot, "node_modules"), name, "1.3.0");
    }
    // Each package sees core as a sibling link into core's own slot,
    // and the app sees each package as a link into its slot.
    for (const name of ["@intelligo-dev/auth", "@intelligo-dev/billing"]) {
      symlinkSync(
        dirs["@intelligo-dev/core"]!,
        path.join(path.dirname(dirs[name]!), "core")
      );
    }
    mkdirSync(path.join(root, "node_modules", "@intelligo-dev"));
    for (const [name, dir] of Object.entries(dirs)) {
      symlinkSync(dir, path.join(root, "node_modules", ...name.split("/")));
    }

    expect(checkPackageVersions(root)).toEqual([]);
  });

  it("finds two cores in a pnpm layout where one package links to another", () => {
    const root = app(DEPS);
    const store = path.join(root, "node_modules", ".pnpm");
    const slot = (name: string, version: string, peer = "") =>
      install(
        path.join(
          store,
          `${name.replace("/", "+")}@${version}${peer}`,
          "node_modules"
        ),
        name,
        version
      );
    const core = slot("@intelligo-dev/core", "1.3.0");
    const otherCore = slot("@intelligo-dev/core", "1.3.0", "_react@18");
    const auth = slot("@intelligo-dev/auth", "1.3.0");
    const billing = slot("@intelligo-dev/billing", "1.3.0");
    symlinkSync(core, path.join(path.dirname(auth), "core"));
    symlinkSync(otherCore, path.join(path.dirname(billing), "core"));
    mkdirSync(path.join(root, "node_modules", "@intelligo-dev"));
    for (const [name, dir] of [
      ["core", core],
      ["auth", auth],
      ["billing", billing],
    ] as const) {
      symlinkSync(dir, path.join(root, "node_modules", "@intelligo-dev", name));
    }

    const results = checkPackageVersions(root);

    expect(results).toHaveLength(1);
    expect(results[0]!.detail).toMatch(/2 copies of @intelligo-dev\/core/);
    expect(results[0]!.detail).toContain("@intelligo-dev/billing");
  });
});
