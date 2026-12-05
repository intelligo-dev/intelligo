/**
 * A checkout with CRLF line endings (Git on Windows converts by default)
 * holds the same files as one with LF. The CLI compares files by hash,
 * so it hashes them as LF, and a new app's `.gitattributes` keeps the
 * checkout LF in the first place.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { hashContents } from "./manifest.js";
import { asInstalled } from "./registry-bundle.js";

const lf = '// A header.\n\nexport const a = 1;\nexport const b = "two";\n';
const crlf = lf.replace(/\n/g, "\r\n");

describe("line endings", () => {
  it("hashes a file the same with CRLF as with LF", () => {
    expect(hashContents(crlf)).toBe(hashContents(lf));
  });

  it("still tells a changed file from an unchanged one", () => {
    expect(hashContents(crlf.replace("1", "2"))).not.toBe(hashContents(lf));
  });

  it("compares an installed file the same with CRLF as with LF", () => {
    expect(asInstalled(crlf)).toBe(asInstalled(lf));
  });

  it("writes a .gitattributes into a new app that keeps the checkout LF", () => {
    const templates = path.resolve(import.meta.dirname, "../templates");
    const manifest = JSON.parse(
      readFileSync(path.join(templates, "manifest.json"), "utf8")
    ) as Record<string, { files: Array<{ template: string; target: string }> }>;
    const entry = manifest["app-scaffold"]!.files.find(
      (file) => file.target === ".gitattributes"
    );

    expect(entry).toBeDefined();
    expect(readFileSync(path.join(templates, entry!.template), "utf8")).toMatch(
      /^\* text=auto eol=lf$/m
    );
  });
});
