import { describe, expect, it, vi } from "vitest";

const after = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request": "from-next" }),
}));
vi.mock("next/server", () => ({ after }));

import { setLogSink, type LogRecord } from "@intelligo-dev/core/logger";

import {
  actionFailure,
  nextBackgroundTasks,
  nextRequestContext,
} from "./index";

describe("actionFailure", () => {
  function logged(run: () => unknown): LogRecord[] {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    try {
      run();
    } finally {
      setLogSink(null);
    }
    return records;
  }

  it("returns the copy it was given, never the error's own text", () => {
    const result = actionFailure(
      "orders",
      new Error('relation "orders" does not exist'),
      "Something went wrong."
    );
    expect(result).toEqual({ success: false, error: "Something went wrong." });
  });

  it("logs an error it was not told to expect, with the error itself", () => {
    const records = logged(() =>
      actionFailure("orders", new Error("pool exhausted"), "Try again.")
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: "error",
      module: "orders",
      error: { type: "Error", message: "pool exhausted" },
    });
    expect((records[0]!.error as { stack?: string }).stack).toContain(
      "pool exhausted"
    );
  });

  it("logs a thrown value that is not an Error too", () => {
    const records = logged(() => actionFailure("orders", "nope", "Try again."));
    expect(records[0]).toMatchObject({ level: "error", error: "nope" });
  });

  it("does not log a caller the guard refused", () => {
    const refused = Object.assign(new Error("Unauthorized"), {
      name: "AuthGuardError",
      code: "unauthenticated",
    });
    const records = logged(() =>
      expect(actionFailure("orders", refused, "Sign in.")).toEqual({
        success: false,
        error: "Sign in.",
      })
    );
    expect(records).toHaveLength(0);
  });
});

describe("nextRequestContext", () => {
  it("reads the current request's headers from Next's request scope", async () => {
    const headers = await nextRequestContext();
    expect(headers.get("x-request")).toBe("from-next");
  });
});

describe("nextBackgroundTasks", () => {
  it("hands the task to Next's after()", () => {
    const task = Promise.resolve();
    nextBackgroundTasks(task);
    expect(after).toHaveBeenCalledWith(task);
  });
});
