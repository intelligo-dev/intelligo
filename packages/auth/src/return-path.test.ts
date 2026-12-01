/**
 * The way back after signing in: what `proxy.ts` records, what a layout
 * reads, and what may never be followed.
 */

import { describe, expect, it } from "vitest";

import {
  REQUESTED_PATH_HEADER,
  recordRequestedPath,
  requestedPath,
  safeReturnPath,
  withNext,
} from "./edge";

const headersWith = (path?: string) =>
  new Headers(path === undefined ? {} : { [REQUESTED_PATH_HEADER]: path });

describe("safeReturnPath", () => {
  it("keeps a path on this site, with its query and hash", () => {
    expect(safeReturnPath("/match?program=12#fees")).toBe(
      "/match?program=12#fees"
    );
  });

  it("resolves dot segments instead of returning the raw input", () => {
    expect(safeReturnPath("/a/../settings")).toBe("/settings");
  });

  it.each([
    ["a full URL", "https://evil.example/x"],
    ["a protocol-relative host", "//evil.example/x"],
    ["a backslash host", "/\\evil.example"],
    ["a tab before a second slash", "/\t/evil.example"],
    ["a relative path", "settings"],
    ["an empty string", ""],
    ["nothing", undefined],
    ["a non-string", 12],
  ])("refuses %s", (_name, value) => {
    expect(safeReturnPath(value)).toBeNull();
  });

  it.each([
    "/.//evil.example",
    "/..//evil.example/x",
    "/%2e//evil.example",
    "/%2E%2e//evil.example",
    "/a/..//evil.example",
    "/././/evil.example?q=1",
    "/.//",
  ])("holds %j to the same rule once it is resolved", (value) => {
    expect(safeReturnPath(value)).toBeNull();
  });

  it("returns a path that stays on this site when read as a URL", () => {
    for (const value of ["/ok//double", "/a//b/../c", "/%2F%2Fevil.example"]) {
      const result = safeReturnPath(value);
      expect(result).not.toBeNull();
      expect(result!.startsWith("//")).toBe(false);
      expect(new URL(result!, "https://app.example").origin).toBe(
        "https://app.example"
      );
    }
  });
});

describe("recordRequestedPath", () => {
  it("records the path and query the request asked for", () => {
    const request = new Request("http://localhost:4000/en/match?program=12");
    recordRequestedPath(request);
    expect(request.headers.get(REQUESTED_PATH_HEADER)).toBe(
      "/en/match?program=12"
    );
  });

  it("overwrites a value the client sent", () => {
    const request = new Request("http://localhost:4000/chat", {
      headers: { [REQUESTED_PATH_HEADER]: "//evil.example" },
    });
    recordRequestedPath(request);
    expect(request.headers.get(REQUESTED_PATH_HEADER)).toBe("/chat");
  });
});

describe("requestedPath", () => {
  it("is null when no proxy recorded a path", () => {
    expect(requestedPath(headersWith())).toBeNull();
  });

  it("returns the recorded path", () => {
    expect(requestedPath(headersWith("/match?program=12"))).toBe(
      "/match?program=12"
    );
  });

  it("drops a locale prefix it is told about", () => {
    expect(requestedPath(headersWith("/en/match?p=1"), ["en", "mn"])).toBe(
      "/match?p=1"
    );
  });

  it("keeps a first segment that is not a locale", () => {
    expect(requestedPath(headersWith("/energy"), ["en", "mn"])).toBe("/energy");
  });

  it("is null for the root, with or without a locale", () => {
    expect(requestedPath(headersWith("/"))).toBeNull();
    expect(requestedPath(headersWith("/en"), ["en"])).toBeNull();
    expect(requestedPath(headersWith("/en/"), ["en"])).toBeNull();
  });

  it("is null for a value that is not a path on this site", () => {
    expect(requestedPath(headersWith("//evil.example/x"))).toBeNull();
  });

  it("holds what is left without the locale to the same rule", () => {
    expect(requestedPath(headersWith("/en//evil.example"), ["en"])).toBeNull();
    expect(
      requestedPath(headersWith("/en//evil.example/x?y=1"), ["en", "mn"])
    ).toBeNull();
  });
});

describe("withNext", () => {
  it("leaves the href alone without a path to return to", () => {
    expect(withNext("/login", null)).toBe("/login");
  });

  it("carries the path, encoded", () => {
    expect(withNext("/login", "/match?program=12")).toBe(
      "/login?next=%2Fmatch%3Fprogram%3D12"
    );
  });

  it("appends to a query the href already has", () => {
    expect(withNext("/onboarding?step=2", "/chat")).toBe(
      "/onboarding?step=2&next=%2Fchat"
    );
  });
});
