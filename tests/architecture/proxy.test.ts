/**
 * The proxy runs at the edge, before every page, where no TCP Postgres
 * driver exists: it redirects and records the path asked for, and never
 * touches the database. A helper imported there that reaches the
 * database client, the auth server or the ORM fails at the edge in
 * production and not in development, so what the proxy may import is a
 * closed list, and so is what the edge entry it uses reaches.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { APPS_DIR, PACKAGES_DIR, ROOT, importSpecifiers } from "./tree";

const PROXIES = [
  path.join(PACKAGES_DIR, "cli/templates/app-scaffold/proxy.ts.tpl"),
  path.join(APPS_DIR, "app/proxy.ts"),
];

/** What a proxy may import: the framework's router, i18n, and the edge entry. */
const EDGE_SAFE = [
  /^next\/server$/,
  /^next-intl\/middleware$/,
  /^@intelligo-dev\/auth\/edge$/,
  /^\.\/i18n\/routing$/,
];

/**
 * What `@intelligo-dev/auth/edge` itself may import. `./helpers` is a
 * type re-export, erased at build; the test below holds it to that.
 */
const EDGE_ENTRY = path.join(PACKAGES_DIR, "auth/src/edge.ts");
const EDGE_ENTRY_IMPORTS = ["better-auth/cookies", "./helpers"];

describe("the proxy stays edge-safe", () => {
  it.each(PROXIES.map((file) => [path.relative(ROOT, file), file]))(
    "%s imports only the router, i18n and the edge entry",
    (_rel, file) => {
      const specs = importSpecifiers(readFileSync(file, "utf8"));
      expect(specs.length).toBeGreaterThan(0);
      const forbidden = specs.filter(
        (spec) => !EDGE_SAFE.some((allowed) => allowed.test(spec))
      );
      expect(
        forbidden,
        "a proxy import outside the edge-safe list can pull the database client or the auth server into the edge bundle"
      ).toEqual([]);
    }
  );

  it("the edge entry reaches the session cookie reader and nothing else", () => {
    const source = readFileSync(EDGE_ENTRY, "utf8");
    expect(importSpecifiers(source).sort()).toEqual(
      [...EDGE_ENTRY_IMPORTS].sort()
    );
  });

  it("takes only a type from ./helpers, which is where the server code lives", () => {
    const source = readFileSync(EDGE_ENTRY, "utf8");
    const fromHelpers = source
      .split("\n")
      .filter((line) => line.includes('"./helpers"'));
    expect(fromHelpers).toHaveLength(1);
    expect(fromHelpers[0]).toMatch(
      /^export \{ type \w+ \} from "\.\/helpers";$/
    );
  });
});
