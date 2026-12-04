/**
 * `intelligo doctor --actions`: the guard check the framework runs on
 * its own pages, run on the app's.
 *
 * A browser can call every exported async function of a `"use server"`
 * module and every verb a `route.ts` exports, whatever page was meant to
 * call it. Each must reach something that refuses a caller who is not
 * signed in or not allowed, or be named in `intelligo.manifest.json` as
 * open to anyone, with why.
 *
 * This reads syntax. It proves that a guard is called, in the function
 * or in a helper of the same module; it does not prove that the queries
 * after it are scoped to the caller's workspace.
 *
 * TypeScript is loaded from the app, which has it: the CLI carries no
 * compiler of its own.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type * as TS from "typescript";

import { readManifest } from "../manifest.js";
import type { CheckResult } from "./doctor.js";

/** Functions that refuse a caller who is not signed in, or not allowed. */
export const FRAMEWORK_GUARDS: ReadonlySet<string> = new Set([
  "@intelligo-dev/auth#requireAuth",
  "@intelligo-dev/auth#requireWorkspace",
  "@intelligo-dev/auth#requireRole",
  "@intelligo-dev/admin#requirePlatformAdmin",
  "@intelligo-dev/admin#requireAdminOrRefuse",
  "@intelligo-dev/admin#requireAdmin",
  // Route wrappers: the handler runs only for a caller they let through.
  "@intelligo-dev/next/route#withAuth",
  "@intelligo-dev/next/route#withWorkspace",
  "@intelligo-dev/next/route#withRole",
  "@intelligo-dev/next/route#withCronSecret",
  // Bindings whose every call resolves and checks the caller itself.
  "@intelligo-dev/chat#createChatHandler",
  // Answers only a request Stripe signed.
  "@intelligo-dev/billing#createStripeWebhookHandler",
  "@intelligo-dev/auth#restoreAccount",
  "@intelligo-dev/admin#startImpersonation",
  "@intelligo-dev/admin#stopImpersonation",
  // The services the installed pages bind, each method of which
  // resolves its actor.
  "@/lib/team#team",
  "@/lib/workspace#workspace",
  "@/lib/profile#profile",
  "@/lib/account-security#accountSecurity",
  "@/lib/onboarding-profile#profile",
  "@/lib/onboarding#onboarding",
]);

/** Installed actions anyone may call, by `<file>#<export>` in the app. */
export const FRAMEWORK_PUBLIC: Readonly<Record<string, string>> = {
  "actions/chat-share.ts#loadSharedConversation":
    "a public share link: the reader is optional, and the conversation's visibility decides what it returns",
  "app/api/health/route.ts#GET":
    "a liveness probe: it answers ok or unavailable and nothing else",
  "app/api/webhooks/local-payment/route.ts#GET":
    "a payment provider's callback: it names an invoice, and the provider is asked what was paid",
  "app/api/webhooks/local-payment/route.ts#POST":
    "a payment provider's callback: it names an invoice, and the provider is asked what was paid",
};

/** `actions` in intelligo.manifest.json, written by hand. */
export type ActionsConfig = {
  /** Guards of the app's own, as `<import specifier>#<export>`. */
  guards?: readonly string[];
  /** Actions and handlers anyone may call, as `<file>#<export>`, each with why. */
  public?: Readonly<Record<string, string>>;
};

export type ActionsReport = {
  /** How many actions and handlers were read. */
  checked: number;
  /** `<file>#<export>` of each that reaches no guard and is not public. */
  unguarded: string[];
  /** Public entries of the app's that name nothing that exists. */
  stale: string[];
};

const USE_SERVER =
  /^\s*(\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/\s*)*["']use server["']/;
const ROUTE_FILE = /(^|\/)app\/(.*\/)?route\.tsx?$/;
const VERBS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

type Callable = { name: string; node: TS.Node };

/** The names `node` calls: `f()` gives `f`, and `a.b.c()` gives `a`. */
function calledNames(ts: typeof TS, node: TS.Node): Set<string> {
  const out = new Set<string>();
  const visit = (child: TS.Node) => {
    if (ts.isCallExpression(child)) {
      let callee: TS.Expression = child.expression;
      while (
        ts.isPropertyAccessExpression(callee) ||
        ts.isElementAccessExpression(callee) ||
        ts.isCallExpression(callee) ||
        ts.isNonNullExpression(callee) ||
        ts.isParenthesizedExpression(callee)
      ) {
        callee = callee.expression;
      }
      if (ts.isIdentifier(callee)) out.add(callee.text);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return out;
}

function hasModifier(
  ts: typeof TS,
  node: TS.Node,
  kind: TS.SyntaxKind
): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
  );
}

/** Where each imported name comes from: `local` → `<specifier>#<export>`. */
function importKeys(ts: typeof TS, source: TS.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const specifier = (statement.moduleSpecifier as TS.StringLiteral).text;
    if (clause.name) out.set(clause.name.text, `${specifier}#default`);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      out.set(bindings.name.text, `${specifier}#*`);
    } else if (bindings) {
      for (const element of bindings.elements) {
        if (element.isTypeOnly) continue;
        out.set(
          element.name.text,
          `${specifier}#${(element.propertyName ?? element.name).text}`
        );
      }
    }
  }
  return out;
}

type Module = {
  /** The module's own functions, which a call may lead into. */
  locals: Map<string, TS.Node>;
  /** What a browser can call, with the code that answers the call. */
  callable: Callable[];
  /** Verbs re-exported from another module of the app: not readable here. */
  opaque: string[];
};

function readModule(
  ts: typeof TS,
  source: TS.SourceFile,
  kind: "actions" | "route"
): Module {
  const locals = new Map<string, TS.Node>();
  const callable: Callable[] = [];
  const opaque: string[] = [];
  const wanted = (name: string) => kind === "actions" || VERBS.has(name);
  const isFunction = (node: TS.Node | undefined) =>
    node !== undefined &&
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      if (!statement.body) continue;
      locals.set(statement.name.text, statement);
      const exported = hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword);
      // A server action is async; a route handler need not be.
      const async = hasModifier(ts, statement, ts.SyntaxKind.AsyncKeyword);
      if (
        exported &&
        wanted(statement.name.text) &&
        (async || kind === "route")
      ) {
        callable.push({ name: statement.name.text, node: statement });
      }
    } else if (ts.isVariableStatement(statement)) {
      const exported = hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword);
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer;
        if (!init) continue;
        if (ts.isIdentifier(declaration.name)) {
          const name = declaration.name.text;
          // A function, or a value a call may go through: a handler
          // made once at the top of the module and called per request.
          locals.set(name, init);
          if (!exported || !wanted(name)) continue;
          if (kind === "route") callable.push({ name, node: init });
          else if (
            isFunction(init) &&
            hasModifier(ts, init, ts.SyntaxKind.AsyncKeyword)
          ) {
            callable.push({ name, node: init });
          }
        } else if (
          exported &&
          kind === "route" &&
          ts.isObjectBindingPattern(declaration.name)
        ) {
          // `export const { POST, DELETE } = createChatHandler(config)`.
          for (const element of declaration.name.elements) {
            if (ts.isIdentifier(element.name) && wanted(element.name.text)) {
              callable.push({ name: element.name.text, node: init });
            }
          }
        }
      }
    } else if (
      kind === "route" &&
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const specifier = (statement.moduleSpecifier as TS.StringLiteral).text;
      // A handler the framework ships is the framework's to guard.
      if (specifier.startsWith("@intelligo-dev/")) continue;
      for (const element of statement.exportClause.elements) {
        if (wanted(element.name.text)) opaque.push(element.name.text);
      }
    }
  }
  return { locals, callable, opaque };
}

/**
 * Reads `files` (paths relative to the app, forward slashes) and
 * reports every action and route handler that reaches no guard.
 */
export function findUnguarded(
  ts: typeof TS,
  files: readonly { file: string; text: string }[],
  config: ActionsConfig = {}
): ActionsReport {
  const guards = new Set([...FRAMEWORK_GUARDS, ...(config.guards ?? [])]);
  const declared = Object.entries(config.public ?? {});
  const open = new Set([
    ...Object.keys(FRAMEWORK_PUBLIC),
    ...declared.filter(([, why]) => why.trim() !== "").map(([key]) => key),
  ]);

  const seenKeys = new Set<string>();
  const unguarded: string[] = [];
  let checked = 0;

  for (const { file, text } of files) {
    const kind = USE_SERVER.test(text)
      ? "actions"
      : ROUTE_FILE.test(file)
        ? "route"
        : null;
    if (!kind) continue;
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const imports = importKeys(ts, source);
    const module = readModule(ts, source, kind);

    for (const name of module.opaque) {
      const key = `${file}#${name}`;
      seenKeys.add(key);
      checked += 1;
      if (!open.has(key)) unguarded.push(key);
    }
    for (const { name, node } of module.callable) {
      const key = `${file}#${name}`;
      seenKeys.add(key);
      checked += 1;
      let guarded = false;
      const seen = new Set<string>([name]);
      const queue: TS.Node[] = [node];
      while (queue.length > 0 && !guarded) {
        for (const called of calledNames(ts, queue.pop()!)) {
          const local = module.locals.get(called);
          if (local) {
            if (!seen.has(called)) {
              seen.add(called);
              queue.push(local);
            }
            continue;
          }
          const imported = imports.get(called);
          if (imported && guards.has(imported)) {
            guarded = true;
            break;
          }
        }
      }
      if (!guarded && !open.has(key)) unguarded.push(key);
    }
  }

  return {
    checked,
    unguarded: unguarded.sort(),
    stale: declared
      .map(([key]) => key)
      .filter((key) => !seenKeys.has(key))
      .sort(),
  };
}

const SKIPPED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".turbo",
  "dist",
  "build",
  "out",
  "coverage",
  "__tests__",
  "_tests",
]);

/** The app's TypeScript sources, as paths relative to it. */
export function appSourceFiles(appRoot: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIPPED_DIRS.has(name)) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !/\.(test|spec|d)\.tsx?$/.test(name)) {
        out.push(path.relative(appRoot, full).split(path.sep).join("/"));
      }
    }
  };
  walk(appRoot);
  return out.sort();
}

/** The app's own TypeScript, or null when it has none installed. */
function loadTypescript(appRoot: string): typeof TS | null {
  try {
    return createRequire(path.join(appRoot, "package.json"))(
      "typescript"
    ) as typeof TS;
  } catch {
    return null;
  }
}

const PROVES =
  "This proves a guard is called, not that the queries after it are scoped to the workspace.";

/** The `--actions` check of `intelligo doctor`, for the app at `appRoot`. */
export function checkActions(appRoot: string): CheckResult[] {
  const ts = loadTypescript(appRoot);
  if (!ts) {
    return [
      {
        name: "actions",
        status: "error",
        detail:
          "typescript is not installed in this app, so its actions cannot be read. Add it as a dev dependency and run this again.",
      },
    ];
  }
  if (!existsSync(path.join(appRoot, "package.json"))) {
    return [
      { name: "actions", status: "error", detail: "No package.json here." },
    ];
  }
  const config =
    (readManifest(appRoot) as { actions?: ActionsConfig } | null)?.actions ??
    {};
  const report = findUnguarded(
    ts,
    appSourceFiles(appRoot).map((file) => ({
      file,
      text: readFileSync(path.join(appRoot, file), "utf8"),
    })),
    config
  );

  const results: CheckResult[] = [];
  if (report.unguarded.length > 0) {
    results.push({
      name: "actions",
      status: "error",
      detail:
        `${report.unguarded.length} of ${report.checked} server actions and route handlers reach no guard: ` +
        `${report.unguarded.join(", ")}. Call requireAuth, requireWorkspace or requireRole ` +
        "(or wrap a route in withAuth, withWorkspace, withRole or withCronSecret), name a guard of your own under " +
        '`actions.guards` in intelligo.manifest.json as "<import>#<export>", or list the function under ' +
        "`actions.public` with why anyone may call it.",
    });
  } else {
    results.push({
      name: "actions",
      status: "ok",
      detail: `${report.checked} server actions and route handlers each reach a guard or are listed as public. ${PROVES}`,
    });
  }
  if (report.stale.length > 0) {
    results.push({
      name: "actions:public",
      status: "warn",
      detail: `intelligo.manifest.json lists as public what no longer exists: ${report.stale.join(", ")}. Remove the entries.`,
    });
  }
  return results;
}
