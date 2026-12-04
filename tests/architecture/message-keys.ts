/**
 * The message keys a source file asks next-intl for, read from its
 * syntax tree: every call on a translator bound by `useTranslations` or
 * `getTranslations`, with the namespace it was bound to.
 *
 * A key with no message behind it renders as the raw key in production
 * and fails no type check, so the rule that uses this reads every item.
 */

import ts from "typescript";

export interface MessageKeyUse {
  /** The namespace and key joined: `chat.message.copy`. */
  key: string;
  /** 1-based line of the call. */
  line: number;
}

const BINDERS = new Set(["useTranslations", "getTranslations"]);
/** `t.rich(key)`, `t.has(key)` and the rest take the key the same way. */
const TRANSLATOR_METHODS = new Set(["rich", "markup", "raw", "has"]);

type Scope = ts.SourceFile | ts.FunctionLikeDeclaration;

const isScope = (node: ts.Node): node is Scope =>
  ts.isSourceFile(node) || ts.isFunctionLike(node);

function scopeOf(node: ts.Node): Scope {
  let current = node.parent;
  while (current && !isScope(current)) current = current.parent;
  return current as Scope;
}

function text(node: ts.Expression | undefined): string | null {
  return node &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;
}

/** The namespace a binder call names: `""` for none, null when computed. */
function namespaceOf(call: ts.CallExpression): string | null {
  const [first] = call.arguments;
  if (!first) return "";
  const literal = text(first);
  if (literal !== null) return literal;
  if (!ts.isObjectLiteralExpression(first)) return null;
  for (const property of first.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "namespace"
    ) {
      return text(property.initializer);
    }
  }
  return "";
}

/** `useTranslations("x")`, or `await getTranslations("x")`. */
function binderCall(node: ts.Expression): ts.CallExpression | null {
  const inner = ts.isAwaitExpression(node) ? node.expression : node;
  return ts.isCallExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    BINDERS.has(inner.expression.text)
    ? inner
    : null;
}

export function messageKeyUses(source: string, jsx: boolean): MessageKeyUse[] {
  const file = ts.createSourceFile(
    jsx ? "module.tsx" : "module.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  // Translator name → namespace, per function: two components in one
  // file each bind their own `t`.
  const bound = new Map<Scope, Map<string, string | null>>();
  const bind = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
      const call = binderCall(node.initializer);
      if (call) {
        const scope = scopeOf(node);
        const names = bound.get(scope) ?? new Map<string, string | null>();
        names.set(node.name.text, namespaceOf(call));
        bound.set(scope, names);
      }
    }
    ts.forEachChild(node, bind);
  };
  bind(file);

  const lookup = (name: string, from: ts.Node): string | null | undefined => {
    let scope: Scope | undefined = scopeOf(from);
    while (scope) {
      const names = bound.get(scope);
      if (names?.has(name)) return names.get(name);
      scope = ts.isSourceFile(scope) ? undefined : scopeOf(scope);
    }
    return undefined;
  };

  const uses: MessageKeyUse[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const translator = ts.isIdentifier(callee)
        ? callee
        : ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            TRANSLATOR_METHODS.has(callee.name.text)
          ? callee.expression
          : null;
      const key = text(node.arguments[0]);
      if (translator && key !== null) {
        const namespace = lookup(translator.text, node);
        if (typeof namespace === "string") {
          uses.push({
            key: namespace ? `${namespace}.${key}` : key,
            line:
              file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return uses;
}
