/**
 * An error logged at error level is logged whole.
 *
 * The logger turns an `Error` into its name, message, stack, code and
 * cause chain, with secrets taken out of its text. A call site that
 * passes `error.message` instead throws the rest away before the logger
 * sees it: a failure inside a product's own agent, tool or hook, caught
 * by the framework, is then one line with no stack, and nothing says
 * which file threw. So a package's `log.error` gives the logger the
 * error, not a string made from it.
 *
 * Warnings are left alone: an expected refusal's message is all it has.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { PACKAGES_DIR, ROOT, walk } from "./tree";

/** `x.message`, `errorMessage(x)`, `String(x)`, or a ternary choosing between them. */
function reducesToText(node: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === "message";
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    return ["errorMessage", "String"].includes(node.expression.text);
  }
  if (ts.isConditionalExpression(node)) {
    return reducesToText(node.whenTrue) || reducesToText(node.whenFalse);
  }
  return false;
}

/** Lines where `<x>.error(message, { error: <text made from an error> })` is called. */
export function reducedErrorLogs(source: string): number[] {
  const file = ts.createSourceFile(
    "module.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "error" &&
      ts.isIdentifier(node.expression.expression) &&
      /^log(ger)?$/.test(node.expression.expression.text)
    ) {
      for (const argument of node.arguments) {
        if (!ts.isObjectLiteralExpression(argument)) continue;
        for (const property of argument.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === "error" &&
            reducesToText(property.initializer)
          ) {
            lines.push(
              file.getLineAndCharacterOfPosition(property.getStart(file)).line +
                1
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

describe("reducedErrorLogs", () => {
  it("finds an error reduced to text in an error-level log", () => {
    const source = `
      log.error("a", { error: errorMessage(error) });
      log.error("b", { id, error: error.message });
      logger.error("c", {
        error: error instanceof Error ? error.message : String(error),
      });
    `;
    expect(reducedErrorLogs(source)).toEqual([2, 3, 5]);
  });

  it("leaves a whole error, a warning and an unrelated field alone", () => {
    const source = `
      log.error("a", { error });
      log.error("b", { error: cause });
      log.warn("c", { error: errorMessage(error) });
      run.fail({ error: errorMessage(error) });
      log.error("d", { reason: error.message });
    `;
    expect(reducedErrorLogs(source)).toEqual([]);
  });
});

describe("error-level logs in the packages", () => {
  const sources = walk(
    PACKAGES_DIR,
    (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)
  ).filter((file) => file.includes(`${path.sep}src${path.sep}`));

  it("reads the packages' source", () => {
    expect(sources.length).toBeGreaterThan(200);
  });

  it("pass the error itself", () => {
    const reduced = sources.flatMap((file) =>
      reducedErrorLogs(readFileSync(file, "utf8")).map(
        (line) => `${path.relative(ROOT, file)}:${line}`
      )
    );
    expect(
      reduced,
      "pass { error } and let the logger serialise it: a message alone has no stack and no cause"
    ).toEqual([]);
  });
});
