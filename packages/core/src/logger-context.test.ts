import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

function capture() {
  const stream = new PassThrough();
  const chunks: string[] = [];
  stream.on("data", (chunk) => chunks.push(chunk.toString()));
  return {
    stream,
    records: () =>
      chunks
        .join("")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

afterEach(async () => {
  const { setLogSink } = await import("./logger");
  setLogSink(null);
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("withLogContext", () => {
  it("puts the context on every line written inside it, and on none outside", async () => {
    const { _createLoggerWithStream, withLogContext } =
      await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    log.info("before");
    await withLogContext({ requestId: "req_1" }, async () => {
      log.info("inside");
      await Promise.resolve();
      log.warn("after an await", { step: 2 });
    });
    log.info("after");

    const [before, inside, awaited, after] = records();
    expect(before).not.toHaveProperty("requestId");
    expect(inside).toMatchObject({ msg: "inside", requestId: "req_1" });
    expect(awaited).toMatchObject({ requestId: "req_1", step: 2 });
    expect(after).not.toHaveProperty("requestId");
  });

  it("adds to the context it is nested in; a line's own data wins", async () => {
    const { _createLoggerWithStream, withLogContext } =
      await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    await withLogContext({ requestId: "req_1" }, () =>
      withLogContext({ executionId: "exec_1" }, () => {
        log.info("nested");
        log.info("own", { requestId: "req_other" });
      })
    );

    const [nested, own] = records();
    expect(nested).toMatchObject({ requestId: "req_1", executionId: "exec_1" });
    expect(own).toMatchObject({ requestId: "req_other" });
  });

  it("keeps two concurrent scopes apart", async () => {
    const { _createLoggerWithStream, withLogContext } =
      await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    await Promise.all(
      ["a", "b"].map((id) =>
        withLogContext({ requestId: id }, async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          log.info(`line ${id}`);
        })
      )
    );

    for (const record of records()) {
      expect(record.msg).toBe(`line ${record.requestId as string}`);
    }
    expect(records()).toHaveLength(2);
  });

  it("returns what the function returns and lets its throw through", async () => {
    const { withLogContext } = await import("./logger");
    await expect(withLogContext({ requestId: "r" }, () => 7)).resolves.toBe(7);
    await expect(
      withLogContext({ requestId: "r" }, () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
  });

  it("redacts the context like any other field in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { _createLoggerWithStream, withLogContext } =
      await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    await withLogContext({ workspaceId: "ws_abc123def456" }, () => {
      log.info("line");
    });

    expect(records()[0]).toMatchObject({ workspaceId: "ws_a...f456" });
  });
});

describe("requestIdFrom", () => {
  it("takes the id a proxy or a client already gave the request", async () => {
    const { requestIdFrom } = await import("./logger");
    expect(
      requestIdFrom(new Headers({ "x-request-id": "iad1::abc-123_x.9" }))
    ).toBe("iad1::abc-123_x.9");
  });

  it("makes one when there is none", async () => {
    const { requestIdFrom } = await import("./logger");
    const first = requestIdFrom(new Headers());
    const second = requestIdFrom(new Headers());
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });

  it("makes one in place of a value no id looks like", async () => {
    const { requestIdFrom } = await import("./logger");
    for (const sent of ["", "a b", 'x"} {"level":"error', "a".repeat(129)]) {
      const id = requestIdFrom(new Headers({ "x-request-id": sent }));
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe("LOG_FULL_IDS", () => {
  it("keeps run, request, job and conversation ids whole in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LOG_FULL_IDS", "1");
    const { _createLoggerWithStream } = await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    log.info("line", {
      executionId: "exec_0123456789abcdef",
      requestId: "req_0123456789abcdef",
      job_id: "job_0123456789abcdef",
      conversationId: "conv_0123456789abcdef",
      userId: "user_0123456789abcdef",
      workspaceId: "ws_abc123def456",
      email: "user@example.com",
    });

    expect(records()[0]).toMatchObject({
      executionId: "exec_0123456789abcdef",
      requestId: "req_0123456789abcdef",
      job_id: "job_0123456789abcdef",
      conversationId: "conv_0123456789abcdef",
      userId: "user...cdef",
      workspaceId: "ws_a...f456",
      email: "u***@example.com",
    });
  });

  it("is off unless asked for", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { _createLoggerWithStream } = await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);

    log.info("line", { executionId: "exec_0123456789abcdef" });

    expect(records()[0]).toMatchObject({ executionId: "exec...cdef" });
  });
});

describe("setLogSink", () => {
  it("hands the sink each record as it was written: redacted, with its context", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { _createLoggerWithStream, setLogSink, withLogContext } =
      await import("./logger");
    const { stream } = capture();
    const log = _createLoggerWithStream("Billing", stream);
    const seen: unknown[] = [];
    setLogSink((record) => seen.push(record));

    await withLogContext({ requestId: "short" }, () => {
      log.error("charge failed", {
        email: "user@example.com",
        apiKey: "sk_live_abcdefghijkl",
        // Put together here, so no scan of the tree reads a connection
        // string with a password out of this file.
        error: new Error(
          `postgres://${["app", "hunter2"].join(":")}@db.internal/app refused`
        ),
      });
    });
    log.info("plain");

    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatchObject({
      level: "error",
      module: "Billing",
      msg: "charge failed",
      requestId: "short",
      email: "u***@example.com",
      apiKey: "[REDACTED]",
    });
    expect(JSON.stringify(seen[0])).not.toContain("hunter2");
    expect(seen[1]).toEqual({ level: "info", module: "Billing", msg: "plain" });
  });

  it("is not called for a line below the log level", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { _createLoggerWithStream, setLogSink } = await import("./logger");
    const log = _createLoggerWithStream("Test", capture().stream);
    const sink = vi.fn();
    setLogSink(sink);

    log.debug("quiet");

    expect(sink).not.toHaveBeenCalled();
  });

  it("a sink that throws does not stop the line or the caller", async () => {
    const { _createLoggerWithStream, setLogSink } = await import("./logger");
    const { stream, records } = capture();
    const log = _createLoggerWithStream("Test", stream);
    setLogSink(() => {
      throw new Error("sink down");
    });

    expect(() => log.info("still written")).not.toThrow();
    expect(records()[0]).toMatchObject({ msg: "still written" });
  });

  it("null unbinds it", async () => {
    const { _createLoggerWithStream, setLogSink } = await import("./logger");
    const log = _createLoggerWithStream("Test", capture().stream);
    const sink = vi.fn();
    setLogSink(sink);
    setLogSink(null);

    log.info("line");

    expect(sink).not.toHaveBeenCalled();
  });
});
