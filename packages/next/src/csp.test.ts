/**
 * The opt-in content security policy: what it lets a page of the
 * framework load, that it is only ever reported, and that nothing an
 * app passes in can end a directive early.
 */

import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "./csp";

/** The policy's directives, by name, each as its list of sources. */
function directives(value: string): Map<string, string[]> {
  return new Map(
    value.split("; ").map((part) => {
      const [name, ...sources] = part.split(" ");
      return [name!, sources] as [string, string[]];
    })
  );
}

describe("contentSecurityPolicy", () => {
  it("is a report-only header: nothing is blocked until the app renames it", () => {
    expect(contentSecurityPolicy().key).toBe(
      "Content-Security-Policy-Report-Only"
    );
  });

  it("lets the framework's pages load from the app alone, with what they inline", () => {
    const policy = directives(contentSecurityPolicy().value);

    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(policy.get("font-src")).toEqual(["'self'", "data:"]);
    expect(policy.get("media-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(policy.get("connect-src")).toEqual(["'self'"]);
    expect(policy.get("frame-src")).toEqual(["'self'"]);
    expect(policy.get("worker-src")).toEqual(["'self'", "blob:"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
  });

  it("lets a form reach the app and Stripe's checkout and portal", () => {
    expect(
      directives(contentSecurityPolicy().value).get("form-action")
    ).toEqual([
      "'self'",
      "https://checkout.stripe.com",
      "https://billing.stripe.com",
    ]);
  });

  it("runs scripts by nonce, and not inline, when given one", () => {
    const scripts = directives(
      contentSecurityPolicy({ nonce: "c2VjcmV0LW5vbmNl" }).value
    ).get("script-src");

    expect(scripts).toEqual([
      "'self'",
      "'nonce-c2VjcmV0LW5vbmNl'",
      "'strict-dynamic'",
    ]);
  });

  it("adds the hosts an app names to their directives, once each", () => {
    const policy = directives(
      contentSecurityPolicy({
        script: ["https://plausible.io"],
        connect: ["https://api.example.com", "wss://live.example.com"],
        img: [
          "https://lh3.googleusercontent.com",
          "https://lh3.googleusercontent.com",
        ],
        frame: ["https://www.youtube-nocookie.com"],
        formAction: ["https://pay.example.mn"],
      }).value
    );

    expect(policy.get("script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://plausible.io",
    ]);
    expect(policy.get("connect-src")).toEqual([
      "'self'",
      "https://api.example.com",
      "wss://live.example.com",
    ]);
    expect(policy.get("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://lh3.googleusercontent.com",
    ]);
    expect(policy.get("frame-src")).toEqual([
      "'self'",
      "https://www.youtube-nocookie.com",
    ]);
    expect(policy.get("form-action")).toContain("https://pay.example.mn");
  });

  it("allows evaluated strings only in development, where React's tooling needs them", () => {
    const scripts = (development: boolean) =>
      directives(contentSecurityPolicy({ development }).value).get(
        "script-src"
      );

    expect(scripts(true)).toContain("'unsafe-eval'");
    expect(scripts(false)).not.toContain("'unsafe-eval'");
    expect(
      directives(contentSecurityPolicy().value).get("script-src")
    ).not.toContain("'unsafe-eval'");
  });

  it("names where violations are reported, last", () => {
    const { value } = contentSecurityPolicy({ reportUri: "/api/csp-report" });
    expect(value.endsWith("; report-uri /api/csp-report")).toBe(true);
    expect(contentSecurityPolicy().value).not.toContain("report-uri");
  });

  it("refuses a source that would end its directive or start another", () => {
    for (const source of [
      "https://a.example; script-src *",
      "https://a.example, https://b.example",
      "https://a.example https://b.example",
      "https://a.example\nscript-src *",
      "",
      "'unsafe-inline'",
      "*",
    ]) {
      expect(
        () => contentSecurityPolicy({ connect: [source] }),
        JSON.stringify(source)
      ).toThrow(/connect/);
    }
  });

  it("names the option a refused source was passed in", () => {
    for (const option of [
      "script",
      "connect",
      "img",
      "frame",
      "formAction",
    ] as const) {
      expect(
        () => contentSecurityPolicy({ [option]: ["not a source"] }),
        option
      ).toThrow(new RegExp(`contentSecurityPolicy: ${option} takes`));
    }
  });

  it("refuses a nonce or a report address that is not shaped like one", () => {
    for (const nonce of ["", "a b", "x'; script-src *", "abc;"]) {
      expect(() => contentSecurityPolicy({ nonce }), nonce).toThrow(/nonce/);
    }
    for (const reportUri of ["", "/a; script-src *", "/a b", "/a,b"]) {
      expect(() => contentSecurityPolicy({ reportUri }), reportUri).toThrow(
        /reportUri/
      );
    }
  });

  it("accepts a scheme, a host, a host with a wildcard label, a port or a path", () => {
    const { value } = contentSecurityPolicy({
      img: [
        "https:",
        "https://*.example.com",
        "https://cdn.example.com:8443",
        "https://cdn.example.com/avatars/",
      ],
    });
    expect(value).toContain(
      "img-src 'self' data: blob: https: https://*.example.com https://cdn.example.com:8443 https://cdn.example.com/avatars/"
    );
  });
});
