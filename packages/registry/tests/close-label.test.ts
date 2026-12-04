/**
 * A dialog's or a sheet's close button has no text, only a name for a
 * screen reader, and the primitive's default is the English word. An
 * item's page is translated; every item therefore passes the name from
 * its own messages, so a Mongolian page does not say "Close".
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const BASE = path.resolve(__dirname, "../base");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    // The primitives themselves, and the kit built from them, take the
    // name as a prop; this rule is about the pages that use them.
    if (full === path.join(BASE, "ui")) continue;
    if (statSync(full).isDirectory()) sources(full, out);
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** Each `<DialogContent …>` or `<SheetContent …>` opening tag, whole. */
const OPENING_TAG = /<(?:Dialog|Sheet)Content\b[^>]*>/g;

describe("a dialog's close button", () => {
  const tags = sources(BASE).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(OPENING_TAG)].map((match) => ({
      file: path.relative(BASE, file),
      tag: match[0],
    }))
  );

  it("finds the dialogs and sheets the items open", () => {
    expect(tags.length).toBeGreaterThan(5);
  });

  it("is named from the item's messages wherever it is shown", () => {
    const unnamed = tags
      .filter(({ tag }) => !/showCloseButton=\{false\}/.test(tag))
      .filter(({ tag }) => !/closeLabel=\{t\(/.test(tag))
      .map(({ file }) => file);
    expect(
      unnamed,
      'pass closeLabel={t("…")}: the default is the English word "Close"'
    ).toEqual([]);
  });

  it("has the name it is given in both locales", () => {
    const missing: string[] = [];
    for (const { file, tag } of tags) {
      const key = /closeLabel=\{t\("([^"]+)"\)\}/.exec(tag)?.[1];
      if (!key) continue;
      const item = file.split(path.sep)[0]!;
      for (const locale of ["en", "mn"]) {
        const messages = JSON.parse(
          readFileSync(
            path.join(BASE, item, "messages", `${locale}.json`),
            "utf8"
          )
        ) as unknown;
        const value = key
          .split(".")
          .reduce<unknown>(
            (node, part) =>
              node && typeof node === "object"
                ? (node as Record<string, unknown>)[part]
                : undefined,
            messages
          );
        if (typeof value !== "string")
          missing.push(`${item} ${locale}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
