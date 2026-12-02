/**
 * Every message key an installed item asks for has a message.
 *
 * An item's copy is its `messages/en.json`, under the item's name as
 * the namespace. A key written wrong in a component passes type-check
 * and renders as the raw key in a product, so each literal key every
 * item passes to a translator is resolved against the item it names.
 * A key built at run time cannot be read here and is not checked.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { messageKeyUses } from "./message-keys";
import { PACKAGES_DIR, ROOT, walk } from "./tree";

const BASE = path.join(PACKAGES_DIR, "registry", "base");

const messagesOf = (item: string): Record<string, unknown> | null => {
  const file = path.join(BASE, item, "messages", "en.json");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)
    : null;
};

/** A message, or a group of them: `t.raw` and `t.has` may name either. */
function resolves(messages: Record<string, unknown>, parts: string[]): boolean {
  let node: unknown = messages;
  for (const part of parts) {
    if (typeof node !== "object" || node === null) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return node !== undefined;
}

describe("messageKeyUses", () => {
  it("reads a key with the namespace its translator was bound to", () => {
    const source = `
      export function A() {
        const t = useTranslations("chat");
        return <p title={t("input.placeholder")}>{t.rich("empty.title", {})}</p>;
      }
      export async function B() {
        const t = await getTranslations("usage");
        const other = await getTranslations({ locale, namespace: "pricing" });
        return [t("title"), other.has("plans.free"), t(\`skipped.\${x}\`)];
      }
    `;
    expect(messageKeyUses(source, true).map((use) => use.key)).toEqual([
      "chat.input.placeholder",
      "chat.empty.title",
      "usage.title",
      "pricing.plans.free",
    ]);
  });

  it("reads a key from a translator bound to no namespace, and none from another function", () => {
    const source = `
      function unrelated(t: (key: string) => string) { return t("not.a.message"); }
      export function C() {
        const t = useTranslations();
        return t("app-shell.nav.home");
      }
    `;
    expect(messageKeyUses(source, false).map((use) => use.key)).toEqual([
      "app-shell.nav.home",
    ]);
  });
});

describe("an item's message keys", () => {
  const sources = walk(BASE, (name) => /\.tsx?$/.test(name));

  const uses = sources.flatMap((file) =>
    messageKeyUses(readFileSync(file, "utf8"), file.endsWith(".tsx")).map(
      (use) => ({ ...use, file: path.relative(ROOT, file) })
    )
  );

  it("reads keys from the registry's source", () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(uses.length).toBeGreaterThan(500);
  });

  it("each resolve to a message in the item they name", () => {
    const missing: string[] = [];
    for (const use of uses) {
      const [item, ...parts] = use.key.split(".");
      const messages = messagesOf(item!);
      // A namespace no item ships is the product's own (`app`, a seam's).
      if (!messages) continue;
      if (!resolves(messages, parts)) {
        missing.push(`${use.file}:${use.line} → ${use.key}`);
      }
    }
    expect(
      missing,
      "a key with no message renders as the raw key; add it to the item's messages/en.json (and mn.json), or fix the key"
    ).toEqual([]);
  });
});
