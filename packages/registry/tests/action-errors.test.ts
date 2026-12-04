/**
 * An installed action turns what it catches into copy fit to show, and
 * never the error's own text. That is right for the reader and silent
 * for the operator: a database that is down, a migration that did not
 * run or a bug in a bound port all read "Something went wrong" in the
 * page and nothing in the log. So an action file that catches also
 * logs, through the framework's logger, which redacts and structures.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const BASE = path.resolve(__dirname, "../base");

/** Files whose every catch hands the error on, with why. */
const RETHROWS: Readonly<Record<string, string>> = {
  "chat-share":
    "answers null for a link that opens nothing, and throws anything else to the route's error boundary, which Next.js logs",
};

const actionFiles = readdirSync(BASE)
  .filter((item) => existsSync(path.join(BASE, item, "actions.ts")))
  .map((item) => ({
    item,
    source: readFileSync(path.join(BASE, item, "actions.ts"), "utf8"),
  }));

const catching = actionFiles.filter(({ source }) =>
  /\bcatch\s*(\(|\{)/.test(source)
);

describe("installed actions that catch", () => {
  it("are found", () => {
    expect(actionFiles.length).toBeGreaterThan(12);
    expect(catching.length).toBeGreaterThan(10);
  });

  it("log through the framework's logger, not the console", () => {
    const silent = catching
      .filter(({ item }) => !(item in RETHROWS))
      .filter(
        ({ source }) =>
          !/from "@intelligo-dev\/core\/logger"/.test(source) ||
          !/\blog\.(error|warn)\(/.test(source)
      )
      .map(({ item }) => item);
    expect(
      silent,
      "these catch an error and log nothing: import createLogger and log what the action does not map"
    ).toEqual([]);

    const onConsole = actionFiles
      .filter(({ source }) => /\bconsole\.(error|warn|log)\(/.test(source))
      .map(({ item }) => item);
    expect(
      onConsole,
      "console output is unstructured and unredacted; use createLogger"
    ).toEqual([]);
  });

  it("lists no file that no longer needs its exception", () => {
    const stale = Object.keys(RETHROWS).filter(
      (item) => !catching.some((file) => file.item === item)
    );
    expect(stale).toEqual([]);
  });
});
