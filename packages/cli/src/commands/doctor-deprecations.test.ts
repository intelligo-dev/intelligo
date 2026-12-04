/**
 * `doctor` names the framework API an app still uses that the next
 * major removes, from the register the framework's own sources are held
 * to, so the major is not where a product first hears of it.
 */

import { describe, expect, it } from "vitest";

import type { Deprecation } from "../deprecations.js";
import {
  deprecationResults,
  findDeprecatedUse,
} from "./doctor-deprecations.js";

const REGISTER: Deprecation[] = [
  {
    code: "INTELLIGO_DEP0001",
    module: "@intelligo-dev/billing",
    kind: "export",
    name: "checkQuota",
    since: "1.0.0-beta.2",
    removeIn: "2.0.0",
    use: "reserveQuota to admit a run",
  },
  {
    code: "INTELLIGO_DEP0002",
    module: "@intelligo-dev/billing",
    kind: "property",
    owner: "CreditBundle",
    name: "credits",
    since: "1.0.0-beta.13",
    removeIn: "2.0.0",
    use: "grant: { amount, currency } in micros",
  },
];

const find = (files: Record<string, string>) =>
  findDeprecatedUse(
    Object.entries(files).map(([file, text]) => ({ file, text })),
    REGISTER
  );

describe("findDeprecatedUse", () => {
  it("finds a deprecated export imported from its module, however the import is written", () => {
    const found = find({
      "lib/a.ts": `import { checkQuota } from "@intelligo-dev/billing";`,
      "lib/b.ts": `import {\n  reserveQuota,\n  checkQuota as check,\n} from '@intelligo-dev/billing';`,
      "lib/c.ts": `const { checkQuota } = await import("@intelligo-dev/billing");`,
    });
    expect(found).toEqual([
      {
        code: "INTELLIGO_DEP0001",
        files: ["lib/a.ts", "lib/b.ts", "lib/c.ts"],
      },
    ]);
  });

  it("does not take the same name from another module, or a mention in prose", () => {
    expect(
      find({
        "lib/a.ts": `import { checkQuota } from "@/lib/quota";`,
        "lib/b.ts": `// checkQuota from "@intelligo-dev/billing" is gone\nimport { reserveQuota } from "@intelligo-dev/billing";`,
        "lib/c.ts": `import { checkQuotaState } from "@intelligo-dev/billing";`,
      })
    ).toEqual([]);
  });

  it("finds a deprecated field where a value of its type is written", () => {
    const found = find({
      "lib/billing-config.ts":
        `import type { CreditBundle } from "@intelligo-dev/billing";\n` +
        `export const BUNDLES: CreditBundle[] = [{ id: "small", credits: 100 }];`,
    });
    expect(found).toEqual([
      { code: "INTELLIGO_DEP0002", files: ["lib/billing-config.ts"] },
    ]);
  });

  it("does not take a field of that name where the type is not in sight", () => {
    expect(
      find({
        "lib/game.ts": `export const player = { credits: 3 };`,
        "lib/types.ts": `import type { CreditBundle } from "@intelligo-dev/billing";\nexport type Bundles = CreditBundle[];`,
      })
    ).toEqual([]);
  });

  it("is empty for an app that uses none of it", () => {
    expect(find({ "lib/a.ts": `export const a = 1;` })).toEqual([]);
  });
});

describe("deprecationResults", () => {
  it("warns once per deprecation, with its code, what replaces it, when it goes and where it is used", () => {
    const results = deprecationResults(
      [{ code: "INTELLIGO_DEP0001", files: ["lib/a.ts", "lib/b.ts"] }],
      REGISTER
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      name: "deprecated:INTELLIGO_DEP0001",
      status: "warn",
    });
    const { detail } = results[0]!;
    expect(detail).toContain("checkQuota");
    expect(detail).toContain("@intelligo-dev/billing");
    expect(detail).toContain("2.0.0");
    expect(detail).toContain("reserveQuota to admit a run");
    expect(detail).toContain("lib/a.ts, lib/b.ts");
  });

  it("names a field by the type that carries it", () => {
    const [result] = deprecationResults(
      [{ code: "INTELLIGO_DEP0002", files: ["lib/billing-config.ts"] }],
      REGISTER
    );
    expect(result!.detail).toContain("CreditBundle.credits");
  });

  it("says nothing when nothing deprecated is used", () => {
    expect(deprecationResults([], REGISTER)).toEqual([]);
  });
});
