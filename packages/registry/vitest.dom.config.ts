import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

import { derivePaths } from "./scripts/tsconfig-paths.mjs";

/**
 * The registry's interaction tests: an item's component rendered in a
 * DOM, with the real primitives under `base/ui`, the seam defaults the
 * item ships and its own English messages, then clicked and typed into.
 *
 * `vitest.config.ts` beside this one renders to static markup in node,
 * which cannot click, type or wait; a form's pending and error states,
 * a menu's keys and a dialog's focus are proven here.
 *
 * `@/` resolves as it does for `type-check`: every target an item ships
 * to the item's own source, anything else to the reference app.
 */
const here = import.meta.dirname;

const registry = JSON.parse(
  readFileSync(path.resolve(here, "registry.json"), "utf8")
) as Parameters<typeof derivePaths>[0];

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const alias = Object.entries(derivePaths(registry) as Record<string, string[]>)
  .filter(([key]) => key !== "@/*")
  .map(([key, [target]]) => ({
    find: new RegExp(`^${escape(key)}$`),
    replacement: path.resolve(here, target!),
  }));

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: [
      // The scaffold's navigation needs the Next.js router.
      {
        find: /^@\/i18n\/navigation$/,
        replacement: path.resolve(here, "tests/dom/stubs/navigation.tsx"),
      },
      ...alias,
      {
        find: /^@\/(.*)$/,
        replacement: path.resolve(here, "../../apps/app/$1"),
      },
    ],
  },
  test: {
    name: "registry-dom",
    globals: true,
    environment: "happy-dom",
    include: ["tests/dom/**/*.dom.test.{ts,tsx}"],
    setupFiles: ["tests/dom/setup.ts"],
  },
});
