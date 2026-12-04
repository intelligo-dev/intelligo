/**
 * A seam file is the app's: a sync never replaces it. So what the
 * framework needs to be able to change must not live in one. These
 * seams hold a product's values and nothing else; the types those
 * values are written against, the defaults and the code that reads
 * them ship in files a sync keeps current.
 *
 * A seam joins this list when its contract is moved out. One that is
 * on it may not grow a type of its own again, or grow long.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ROOT } from "./tree";

const REGISTRY = path.join(ROOT, "packages/registry");

type RegistryJson = {
  items: Array<{
    name: string;
    files?: Array<{ path: string; target?: string }>;
  }>;
};

const registry = JSON.parse(
  readFileSync(path.join(REGISTRY, "registry.json"), "utf8")
) as RegistryJson;
const requires = JSON.parse(
  readFileSync(path.join(REGISTRY, "requires.json"), "utf8")
) as { seams: Record<string, string> };

/** Seam target → the synced file its types come from, and its line budget. */
const SEAMS: Record<string, { contract: string; lines: number }> = {
  "lib/shell-config.tsx": { contract: "lib/seams/shell.ts", lines: 10 },
  "lib/chat-config.tsx": { contract: "lib/seams/chat.ts", lines: 20 },
  "lib/chat-canvas-config.tsx": {
    contract: "components/chat/canvas/types.ts",
    lines: 12,
  },
  "lib/chat-renderers.tsx": {
    contract: "components/chat/renderers/types.ts",
    lines: 70,
  },
};

function shipped(target: string): { item: string; source: string } {
  for (const item of registry.items) {
    const file = item.files?.find((entry) => entry.target === target);
    if (file) {
      return {
        item: item.name,
        source: readFileSync(path.join(REGISTRY, file.path), "utf8"),
      };
    }
  }
  throw new Error(`no registry item ships ${target}`);
}

/** The lines that are code: not blank, and not part of a comment. */
function codeLines(source: string): string[] {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("//"));
}

describe("seams whose contract is synced", () => {
  it.each(Object.entries(SEAMS))(
    "%s declares no type of its own and stays short",
    (target, { lines }) => {
      const { source } = shipped(target);
      const code = codeLines(source);

      // `export type { X } from` hands a contract type on; a declaration
      // is the contract coming back into the file a sync cannot reach.
      const declared = code.filter((line) =>
        /^(export\s+)?(interface\s+\w+|type\s+\w+\s*(<[^=]*>)?\s*=)/.test(line)
      );
      expect(declared, `${target} declares a type`).toEqual([]);
      expect(
        code.length,
        `${target} has ${code.length} lines of code`
      ).toBeLessThanOrEqual(lines);
    }
  );

  it.each(Object.entries(SEAMS))(
    "%s reads its types from a file the same item ships and a sync replaces",
    (target, { contract }) => {
      const seam = shipped(target);
      const types = shipped(contract);

      expect(types.item).toBe(seam.item);
      expect(Object.keys(requires.seams)).toContain(target);
      expect(Object.keys(requires.seams)).not.toContain(contract);
      expect(seam.source).toContain(
        `@/${contract.replace(/\.(tsx?|jsx?)$/, "")}`
      );
    }
  );

  it("is every seam this file names, and each is a seam", () => {
    for (const target of Object.keys(SEAMS)) {
      expect(requires.seams, target).toHaveProperty([target]);
    }
  });
});
