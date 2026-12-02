/**
 * The import scanner every boundary rule reads through. A rule is only
 * as strong as the scanner: an import it does not see crosses any
 * boundary unnoticed, and one it sees in a comment fails a rule that
 * was never broken.
 */

import { describe, expect, it } from "vitest";

import { computedImports, importSpecifiers } from "./tree";

describe("importSpecifiers", () => {
  it("reads every form of import, export and require", () => {
    const source = `
      import a from "one";
      import { b } from 'two';
      import * as c from "three";
      import "four";
      import type { D } from "five";
      export { e } from "six";
      export * from "seven";
      import eight = require("eight");
      const nine = await import("nine");
      const ten = require("ten");
      const eleven = await import(\`eleven\`);
    `;
    expect(importSpecifiers(source)).toEqual([
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
      "ten",
      "eleven",
    ]);
  });

  it("reads an import whose clause spans lines or shares one", () => {
    const source = `
      import {
        a,
        b,
      } from "spread";
      const x = 1; import y from "same-line";
      const z = import(
        /* why */ "commented-call"
      );
    `;
    expect(importSpecifiers(source)).toEqual([
      "spread",
      "same-line",
      "commented-call",
    ]);
  });

  it("does not read an import out of a comment or a string", () => {
    const source = `
      // import nope from "in-a-line-comment";
      /*
        import nope from "in-a-block-comment";
        const x = require("in-a-block-comment-too");
      */
      const text = 'import nope from "in-a-string"';
      const template = \`
        import nope from "in-a-template";
      \`;
      import real from "real";
    `;
    expect(importSpecifiers(source)).toEqual(["real"]);
  });

  it("reads imports in a file that holds JSX and one that holds a generic arrow", () => {
    const jsx = `
      import { Button } from "ui";
      export const A = () => <Button onClick={() => import("lazy")}>x</Button>;
    `;
    const generic = `
      import { z } from "schema";
      export const id = <T>(value: T) => value;
      export const late = () => import("after-generic");
    `;
    expect(importSpecifiers(jsx)).toEqual(["ui", "lazy"]);
    expect(importSpecifiers(generic)).toEqual(["schema", "after-generic"]);
  });
});

describe("computedImports", () => {
  it("finds an import or require whose target is worked out at run time", () => {
    const source = `
      const name = "@intelligo-dev/" + "billing";
      const a = await import(name);
      const b = require(\`@intelligo-dev/\${part}\`);
      const c = await import("literal");
      const d = require("literal-too");
    `;
    expect(computedImports(source)).toEqual([
      "import(name)",
      "require(`@intelligo-dev/${part}`)",
    ]);
  });

  it("leaves a method called import or require alone", () => {
    const source = `
      loader.import(name);
      module.require(name);
      const fn = (require: (id: string) => unknown) => require;
    `;
    expect(computedImports(source)).toEqual([]);
  });
});
