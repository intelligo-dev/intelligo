/**
 * Which callers a cookie-authenticated write is taken from. The table
 * is the policy: a row that moves is a change to who can act as a
 * signed-in reader.
 */

import { describe, expect, it } from "vitest";

import { checkRequestOrigin } from "./request-origin";

const APP = "https://app.example.com";

function request(
  method: string,
  headers: Record<string, string> = {},
  url = `${APP}/api/chat`
): Request {
  return new Request(url, { method, headers });
}

const policy = { appOrigin: APP, allowed: ["https://widget.partner.com"] };

describe("checkRequestOrigin", () => {
  it.each([
    ["the app's own page", { origin: APP }],
    [
      "an origin the deployment listed",
      { origin: "https://widget.partner.com" },
    ],
    ["a caller that is not a browser: no Origin, no fetch metadata", {}],
    [
      "a browser that sends no Origin on a same-origin request",
      { "sec-fetch-site": "same-origin" },
    ],
    [
      "a request the reader made themselves (typed address, bookmark)",
      { "sec-fetch-site": "none" },
    ],
  ])("takes a POST from %s", (_who, headers) => {
    expect(checkRequestOrigin(request("POST", headers), policy)).toEqual({
      allowed: true,
    });
  });

  it.each([
    ["another site", { origin: "https://evil.example" }],
    // The session cookie is SameSite=Lax, which a sibling origin of the
    // same site passes: this is the case the check exists for.
    [
      "a sibling origin of the same site",
      { origin: "https://www.example.com" },
    ],
    ["the same host on another scheme", { origin: "http://app.example.com" }],
    [
      "the same host on another port",
      { origin: "https://app.example.com:8443" },
    ],
    ["a sandboxed frame or a file", { origin: "null" }],
    [
      "an origin that only starts like the app's",
      { origin: `${APP}.evil.example` },
    ],
    [
      "a cross-site request whose Origin was stripped",
      { "sec-fetch-site": "cross-site" },
    ],
  ])("refuses a POST from %s", (_who, headers) => {
    const result = checkRequestOrigin(request("POST", headers), policy);
    expect(result.allowed).toBe(false);
  });

  it("says which origin it refused, for the log", () => {
    expect(
      checkRequestOrigin(
        request("POST", { origin: "https://evil.example" }),
        policy
      )
    ).toEqual({ allowed: false, origin: "https://evil.example" });
    expect(
      checkRequestOrigin(
        request("DELETE", { "sec-fetch-site": "cross-site" }),
        policy
      )
    ).toEqual({ allowed: false, origin: null });
  });

  it.each(["GET", "HEAD", "OPTIONS"])(
    "does not judge a %s, which changes nothing",
    (method) => {
      expect(
        checkRequestOrigin(
          request(method, { origin: "https://evil.example" }),
          policy
        )
      ).toEqual({ allowed: true });
    }
  );

  it("takes the origin the request itself was addressed to, where no app URL is configured", () => {
    // A preview deployment answers on a URL no variable names.
    const preview = "https://feature-x.preview.example.dev";
    expect(
      checkRequestOrigin(
        request("POST", { origin: preview }, `${preview}/api/chat`),
        { appOrigin: null, allowed: [] }
      )
    ).toEqual({ allowed: true });
    expect(
      checkRequestOrigin(
        request("POST", { origin: APP }, `${preview}/api/chat`),
        { appOrigin: null, allowed: [] }
      ).allowed
    ).toBe(false);
  });

  it("reads a configured app URL with a path or a trailing slash as its origin", () => {
    expect(
      checkRequestOrigin(
        request("POST", { origin: APP }, "http://10.0.0.5/api/chat"),
        {
          appOrigin: `${APP}/`,
          allowed: [],
        }
      )
    ).toEqual({ allowed: true });
  });

  it("ignores a configured app URL that is not one", () => {
    expect(
      checkRequestOrigin(request("POST", { origin: "https://evil.example" }), {
        appOrigin: "not a url",
        allowed: [],
      }).allowed
    ).toBe(false);
  });
});
