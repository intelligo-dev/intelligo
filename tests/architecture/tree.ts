import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";

/** The repository root. */
export const ROOT = path.resolve(__dirname, "../..");

export const PACKAGES_DIR = path.join(ROOT, "packages");
export const APPS_DIR = path.join(ROOT, "apps");
/** Production tools that are workspaces but never deployed or published. */
export const TOOLS_DIR = path.join(ROOT, "tools");

/**
 * Packages dissolved into the framework rather than kept as their own
 * package. They exist nowhere, and no package, application or registry
 * item may declare or import one — a consumer would find nothing on npm
 * to resolve it to.
 */
export const DISSOLVED_PACKAGES = [
  "@intelligo-dev/ai",
  "@intelligo-dev/agents",
] as const;

/**
 * Packages folded into a subpath of a package that already existed.
 * The code still exists, so the rule that refuses the old name says
 * where.
 */
export const FOLDED_PACKAGES: Readonly<Record<string, string>> = {
  "@intelligo-dev/money": "@intelligo-dev/core/money",
  "@intelligo-dev/http":
    "@intelligo-dev/core/request-context (the contract) and @intelligo-dev/next (the Next.js binding)",
  "@intelligo-dev/billing-core":
    "@intelligo-dev/billing/{plans,plan-registry,payment,quota-types}",
};

/** Directory names to never descend into: build output and installs. */
export const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  ".next",
  ".turbo",
  ".astro",
  ".wrangler",
  ".git",
  "coverage",
  // `pnpm test:mutation` copies the whole tree into a sandbox per test
  // runner process and edits the copies. Walking one means reading the
  // repository twice, the second time with deliberately broken source.
  ".stryker-tmp",
  "reports",
  // Remotion's bundle and rendered output (tools/film), gitignored; the
  // minified bundle trips the credential patterns.
  "build",
  "out",
  // eve's server build and dev snapshots (apps/showcase), gitignored:
  // bundled dependencies, not this repository's source.
  ".output",
  ".eve",
]);

/** Sub-directories of `dir` that carry a package.json. */
export function listWorkspaces(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => {
        try {
          return statSync(path.join(dir, name, "package.json")).isFile();
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

/**
 * The workspaces under `dir` that ship to npm: every one not marked
 * `private`. `packages/registry` is the private one — item source the
 * toolchain owns, installed through shadcn rather than resolved from a
 * registry — and no rule about a published package applies to it.
 */
export function listPublishedWorkspaces(dir: string): string[] {
  return listWorkspaces(dir).filter((name) => {
    const manifest = JSON.parse(
      readFileSync(path.join(dir, name, "package.json"), "utf8")
    ) as { private?: boolean };
    return manifest.private !== true;
  });
}

/** Every file under `dir` whose name matches `accept`, skipping build output. */
export function walk(
  dir: string,
  accept: (name: string) => boolean,
  out: string[] = []
): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, accept, out);
    else if (accept(entry)) out.push(full);
  }
  return out;
}

/**
 * A source file's syntax tree. JSX and a generic arrow function
 * (`<T>(value: T) => value`) cannot both be parsed one way, so a file
 * is read as TSX only when it holds a closing tag.
 */
function parse(source: string): ts.SourceFile {
  const jsx = /<\/[A-Za-z>]|\/>/.test(source);
  return ts.createSourceFile(
    jsx ? "module.tsx" : "module.ts",
    source,
    ts.ScriptTarget.Latest,
    false,
    jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
}

/** `import(x)` or a bare `require(x)`, with its one argument. */
function loadCall(node: ts.Node): ts.Expression | null {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return null;
  const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire =
    ts.isIdentifier(node.expression) && node.expression.text === "require";
  return isImport || isRequire ? node.arguments[0]! : null;
}

/** A string or a template with nothing interpolated: a specifier as written. */
function literal(node: ts.Expression): string | null {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : null;
}

/**
 * Module specifiers from static and dynamic imports, exports and
 * requires, in source order, read from the syntax tree: an import in a
 * comment or a string is not one, and one that shares a line or spans
 * several is.
 */
export function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specs.push(node.moduleReference.expression.text);
    } else {
      const argument = loadCall(node);
      const spec = argument ? literal(argument) : null;
      if (spec !== null) specs.push(spec);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return specs;
}

/**
 * Every `import(…)` and `require(…)` whose target is worked out at run
 * time, as written. No boundary rule can read where one of these goes.
 */
export function computedImports(source: string): string[] {
  const file = parse(source);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const argument = loadCall(node);
    if (argument && literal(argument) === null) {
      found.push(node.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** `@intelligo-dev/core/db` → `@intelligo-dev/core`; anything else → null. */
export function intelligoPackage(spec: string): string | null {
  return spec.startsWith("@intelligo-dev/")
    ? spec.split("/").slice(0, 2).join("/")
    : null;
}
