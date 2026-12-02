import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PassThrough } from "node:stream";

// The logger module reads process.env.NODE_ENV at module load time,
// so we must use vi.stubEnv + vi.resetModules + dynamic imports to test
// different environment behaviors.

/** Collect pino JSON output into a buffer via PassThrough stream */
function createTestStream() {
  const stream = new PassThrough();
  const chunks: string[] = [];
  stream.on("data", (chunk) => chunks.push(chunk.toString()));
  return {
    stream,
    getOutput: () => chunks.join(""),
    getLines: () => chunks.join("").trim().split("\n"),
  };
}

describe("Logger", () => {
  describe("in development mode", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "development");
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it("creates logger with context and logs messages", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("TestModule", stream);
      log.info("test message");
      const output = getOutput();
      expect(output).toContain("TestModule");
      expect(output).toContain("test message");
    });

    it("does not redact emails in development", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.info("user", { email: "user@example.com" });
      const output = getOutput();
      expect(output).toContain("user@example.com");
    });

    it("logs debug messages in development", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.debug("debug info");
      const output = getOutput();
      expect(output).toContain("debug info");
    });

    it("logs error level messages", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.error("something broke");
      const output = getOutput();
      expect(output).toContain("something broke");
    });

    it("logs an Error's message, stack, code and cause instead of {}", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getLines } = createTestStream();
      const log = _createLoggerWithStream("TestModule", stream);
      const cause = Object.assign(new Error("socket hang up"), {
        code: "ECONNRESET",
      });
      log.error("Seeding failed", {
        error: Object.assign(new TypeError("bad row"), { cause }),
      });
      const { error } = JSON.parse(getLines()[0]!) as {
        error: Record<string, unknown>;
      };
      expect(error).toMatchObject({
        type: "TypeError",
        message: "bad row",
        cause: { type: "Error", message: "socket hang up", code: "ECONNRESET" },
      });
      expect(String(error.stack)).toContain("bad row");
    });

    it("takes the secrets out of an Error's own text, in its cause too", async () => {
      // A driver or a provider writes what it was given into its error:
      // the connection string, the key. Redaction by key name never
      // sees those, since the key is `message`.
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput, getLines } = createTestStream();
      const log = _createLoggerWithStream("TestModule", stream);
      const cause = new Error(
        // Put together here, so no scan of the tree reads a connection
        // string with a password out of this file.
        `connect ECONNREFUSED postgres://${["app_user", "s3cr3t-pw"].join(":")}@db.internal:5432/app`
      );
      log.error("Settlement failed", {
        error: Object.assign(
          new Error(
            "401 from provider: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig was rejected (key sk_live_51Nabcdefghijklmnop, signing whsec_abcdefghijklmnop123)"
          ),
          { cause }
        ),
      });

      const output = getOutput();
      for (const secret of [
        "s3cr3t-pw",
        "app_user:",
        "eyJhbGciOiJIUzI1NiJ9",
        "sk_live_51Nabcdefghijklmnop",
        "whsec_abcdefghijklmnop123",
      ]) {
        expect(output).not.toContain(secret);
      }
      const { error } = JSON.parse(getLines()[0]!) as {
        error: { message: string; stack: string; cause: { message: string } };
      };
      // What is left still says what happened and where.
      expect(error.message).toContain("401 from provider");
      expect(error.message).toContain("Bearer [REDACTED]");
      expect(error.cause.message).toBe(
        "connect ECONNREFUSED postgres://[REDACTED]@db.internal:5432/app"
      );
      expect(error.stack).toContain("logger.test.ts");
    });

    it("leaves an Error's text alone when it holds nothing shaped like a secret", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getLines } = createTestStream();
      const log = _createLoggerWithStream("TestModule", stream);
      const message =
        "Cannot read properties of undefined (reading 'id') at https://app.example.com/chat?step=2, task risk_review, skill sk-1";
      log.error("Turn failed", { error: new Error(message) });
      const { error } = JSON.parse(getLines()[0]!) as {
        error: { message: string };
      };
      expect(error.message).toBe(message);
    });

    it("logs warn level messages", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.warn("warning");
      const output = getOutput();
      expect(output).toContain("warning");
    });
  });

  describe("in production mode", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "production");
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it("redacts emails in production", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.info("user", { email: "user@example.com" });
      const output = getOutput();
      expect(output).toContain("u***@example.com");
      expect(output).not.toContain("user@example.com");
    });

    it("redacts IDs in production", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.info("workspace", { workspaceId: "ws_abc123def456" });
      const output = getOutput();
      expect(output).toContain("ws_a...f456");
      expect(output).not.toContain("ws_abc123def456");
    });

    it("redacts a credential nested inside the data", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.error("request failed", {
        request: { headers: { authorization: "Bearer sk_live_123" } },
        attempts: [{ token: "t-1" }],
      });
      const output = getOutput();
      expect(output).not.toContain("sk_live_123");
      expect(output).not.toContain("t-1");
      expect(output).toContain("[REDACTED]");
    });

    it("keeps token counts and still redacts token strings", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.info("turn settled", {
        inputTokens: 1234,
        usage: { cacheReadTokens: 987, cache_write_tokens: 65, tokenCount: 43 },
        token: 777777,
        accessToken: "at-secret",
        refresh_tokens: "rt-secret",
      });
      const line = JSON.parse(getOutput().trim());
      expect(line.inputTokens).toBe(1234);
      expect(line.usage).toEqual({
        cacheReadTokens: 987,
        cache_write_tokens: 65,
        tokenCount: 43,
      });
      expect(line.token).toBe("[REDACTED]");
      expect(line.accessToken).toBe("[REDACTED]");
      expect(line.refresh_tokens).toBe("[REDACTED]");
    });

    it("leaves a value whose key merely contains 'id' alone", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.info("call", {
        provider: "openai-provider-x",
        userId: "user_1234567890",
      });
      const output = getOutput();
      expect(output).toContain("openai-provider-x");
      expect(output).not.toContain("user_1234567890");
    });

    it("suppresses debug messages in production", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getOutput } = createTestStream();
      const log = _createLoggerWithStream("Test", stream);
      log.debug("should not appear");
      const output = getOutput();
      expect(output).not.toContain("should not appear");
    });

    it("outputs valid JSON in production", async () => {
      const { _createLoggerWithStream } = await import("./logger");
      const { stream, getLines } = createTestStream();
      const log = _createLoggerWithStream("ProdTest", stream);
      log.info("hello prod");
      const lines = getLines();
      const parsed = JSON.parse(lines[0]!);
      expect(parsed.module).toBe("ProdTest");
      expect(parsed.msg).toBe("hello prod");
    });
  });
});

describe("logLevel", () => {
  it("takes LOG_LEVEL when it names a level, else follows NODE_ENV", async () => {
    const { logLevel } = await import("./logger");
    expect(logLevel({ LOG_LEVEL: "warn" })).toBe("warn");
    expect(logLevel({ LOG_LEVEL: " TRACE " })).toBe("trace");
    expect(logLevel({ LOG_LEVEL: "loud", NODE_ENV: "production" })).toBe(
      "info"
    );
    expect(logLevel({ NODE_ENV: "production" })).toBe("info");
    expect(logLevel({ NODE_ENV: "development" })).toBe("debug");
  });
});
