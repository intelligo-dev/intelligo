/**
 * The response headers a new app sends on every page, read from the
 * scaffold's `next.config.mjs` template: no framing, no plugins, no
 * `<base>` pointed elsewhere, the browser features the pages do not use
 * switched off, and a window another site opened cut off from this one.
 *
 * The template is read as text: it carries a placeholder `create` fills
 * in, so it does not load as a module.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { PACKAGES_DIR } from "./tree";

const template = readFileSync(
  path.join(PACKAGES_DIR, "cli/templates/app-scaffold/next.config.mjs.tpl"),
  "utf8"
);

/** Every `{ key, value }` pair of the template's `headers()`. */
function scaffoldHeaders(): Map<string, string> {
  const headers = new Map<string, string>();
  const pair = /key:\s*"([^"]+)",\s*value:\s*((?:"[^"]*"|\s|\+)+)/g;
  for (const match of template.matchAll(pair)) {
    const value = [...match[2]!.matchAll(/"([^"]*)"/g)]
      .map((part) => part[1])
      .join("");
    headers.set(match[1]!, value);
  }
  return headers;
}

/** A policy's directives, by name. */
function directives(policy: string, separator: string): Map<string, string> {
  return new Map(
    policy
      .split(separator)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...rest] = part.split(/[\s=]/);
        return [name!, part.slice(name!.length).replace(/^[\s=]+/, "")] as [
          string,
          string,
        ];
      })
  );
}

describe("the scaffold's response headers", () => {
  const headers = scaffoldHeaders();

  it("keeps the headers it has always sent", () => {
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(headers.get("Strict-Transport-Security")).toMatch(
      /^max-age=\d{8,}; includeSubDomains$/
    );
  });

  it("refuses framing, plugins and a base URL that is not its own", () => {
    const csp = directives(headers.get("Content-Security-Policy") ?? "", ";");
    expect(csp.get("frame-ancestors")).toBe("'none'");
    expect(csp.get("object-src")).toBe("'none'");
    expect(csp.get("base-uri")).toBe("'self'");
  });

  it("restricts nothing a page of the scaffold needs to load or run", () => {
    // Scripts, styles, frames and form targets stay the app's to
    // declare: a policy for them written here would be wrong for an app
    // with its own analytics, checkout or embeds.
    const csp = directives(headers.get("Content-Security-Policy") ?? "", ";");
    for (const name of [
      "default-src",
      "script-src",
      "style-src",
      "connect-src",
      "frame-src",
      "form-action",
    ]) {
      expect(csp.has(name), name).toBe(false);
    }
  });

  it("switches off the browser features no shipped page uses, and keeps the microphone for voice input", () => {
    const policy = directives(headers.get("Permissions-Policy") ?? "", ",");
    for (const feature of ["camera", "geolocation", "payment", "usb"]) {
      expect(policy.get(feature), feature).toBe("()");
    }
    expect(policy.get("microphone")).toBe("(self)");
  });

  it("cuts a window another site opened off from the app, without breaking a popup the app opens", () => {
    expect(headers.get("Cross-Origin-Opener-Policy")).toBe(
      "same-origin-allow-popups"
    );
  });
});
