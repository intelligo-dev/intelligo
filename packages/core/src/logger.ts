/**
 * Structured pino logger. Emails and ids are redacted in production and
 * passed through in development; credential fields are always redacted.
 *
 * ```typescript
 * import { createLogger } from "@intelligo-dev/core/logger";
 * const log = createLogger("MyModule");
 * log.info("User created", { email: "user@example.com" });
 * // Production: {"level":30,"module":"MyModule","msg":"User created","email":"u***@example.com"}
 * // Development: {"level":30,"module":"MyModule","msg":"User created","email":"user@example.com"}
 * ```
 */

import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Redact email addresses in production.
 * user@example.com -> u***@example.com
 */
function redactEmail(email: string): string {
  if (!isProduction) return email;
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***@***";
  return `${local[0]}***@${domain}`;
}

/**
 * Redact IDs in production (workspace IDs, UUIDs).
 * ws_abc123def456 -> ws_a...f456
 * 550e8400-e29b-41d4-a716-446655440000 -> 550e...0000
 */
function redactId(id: string): string {
  if (!isProduction) return id;
  if (id.length <= 8) return id;
  return `${id.slice(0, 4)}...${id.slice(-4)}`;
}

/**
 * Field name fragments whose values are always replaced with [REDACTED], in
 * every environment. Exported so an error reporter's scrubber can share the
 * list.
 */
export const CREDENTIAL_KEY_FRAGMENTS = [
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "api_key",
  "authorization",
  "auth_header",
  "cookie",
  "session_token",
  "session_secret",
  "credit_card",
  "creditcard",
  "card_number",
  "cvv",
] as const;

/** True when `key` contains any credential fragment (case-insensitive substring). */
export function isCredentialKey(key: string): boolean {
  const lower = key.toLowerCase();
  return CREDENTIAL_KEY_FRAGMENTS.some((needle) => lower.includes(needle));
}

/**
 * A token count (`inputTokens`, `cache_read_tokens`, `tokenCount`) holding a
 * number. It contains the "token" fragment but is usage, not a credential;
 * a string under the same key is still redacted.
 */
function isTokenCount(key: string, value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    /tokens$|token_?count$/i.test(key)
  );
}

/**
 * An identifier's key: `id`, `userId`, `workspace_id`. Matched as a
 * suffix, not a substring, so `provider` or `paid` keep their values.
 */
function isIdKey(key: string): boolean {
  return /^id$|[a-z0-9]Id$|[_-]id$/.test(key) || /workspace/i.test(key);
}

/** Nested objects and arrays are walked, to this depth, so a credential inside one is still found. */
const MAX_REDACT_DEPTH = 6;

/**
 * What a secret looks like inside free text. Redaction by key name
 * cannot see these: a driver puts the connection string into its
 * error's message, a provider its key, and the key there is `message`.
 */
const SECRETS_IN_TEXT: ReadonlyArray<[RegExp, string]> = [
  // `scheme://user:password@host`: the credentials go, the host stays.
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, "$1[REDACTED]@"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer [REDACTED]"],
  // Provider key shapes: `sk_live_…`, `rk_test_…`, `whsec_…`, `sk-…`.
  [
    /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}|\bsk-[A-Za-z0-9_-]{16,}/g,
    "[REDACTED]",
  ],
];

/**
 * An error's message or stack with anything shaped like a secret
 * replaced. In every environment: an error's text is read by whoever
 * reads the log, and a development log is pasted into an issue.
 */
function scrubSecrets(text: string): string {
  let scrubbed = text;
  for (const [pattern, replacement] of SECRETS_IN_TEXT) {
    scrubbed = scrubbed.replace(pattern, replacement);
  }
  return scrubbed;
}

/**
 * An `Error` as data. Its fields are not own enumerable properties, so
 * logged as-is it prints `{}`: the name, message, stack, a `code` and the
 * `cause` chain are copied out.
 */
function serializeError(error: Error, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: error.name,
    message: scrubSecrets(error.message),
  };
  if (error.stack) out.stack = scrubSecrets(error.stack);
  const code = (error as { code?: unknown }).code;
  if (code !== undefined) out.code = code;
  const cause = (error as { cause?: unknown }).cause;
  if (cause !== undefined) out.cause = redactValue("cause", cause, depth + 1);
  return out;
}

function redactValue(key: string, value: unknown, depth: number): unknown {
  if (isCredentialKey(key) && !isTokenCount(key, value)) return "[REDACTED]";

  if (value !== null && typeof value === "object") {
    if (depth >= MAX_REDACT_DEPTH) return "[TRUNCATED]";
    if (value instanceof Error) return serializeError(value, depth);
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(key, item, depth + 1));
    }
    if (Object.getPrototypeOf(value) === Object.prototype) {
      return redactObject(value as Record<string, unknown>, depth + 1);
    }
    return value;
  }

  // Email and id redaction is production-only, so development logs show
  // real values.
  if (!isProduction || typeof value !== "string") return value;
  if (key.toLowerCase().includes("email")) return redactEmail(value);
  if (isIdKey(key)) return redactId(value);
  return value;
}

function redactObject(
  data: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    redacted[key] = redactValue(key, value, depth);
  }
  return redacted;
}

function redactData(data: Record<string, unknown>): Record<string, unknown> {
  return redactObject(data, 0);
}

const LEVELS = ["fatal", "error", "warn", "info", "debug", "trace"] as const;

/**
 * `LOG_LEVEL` when it names a level, else `info` in production and
 * `debug` elsewhere.
 */
export function logLevel(
  env: Record<string, string | undefined> = process.env
): string {
  const asked = env.LOG_LEVEL?.trim().toLowerCase();
  if (asked && (LEVELS as readonly string[]).includes(asked)) return asked;
  return env.NODE_ENV === "production" ? "info" : "debug";
}

const baseLogger = pino({
  level: logLevel(),
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  timestamp: isProduction ? pino.stdTimeFunctions.isoTime : false,
});

class Logger {
  private pino: pino.Logger;

  constructor(context: string) {
    this.pino = baseLogger.child({ module: context });
  }

  info(message: string, data?: Record<string, unknown>) {
    if (data) {
      this.pino.info(redactData(data), message);
    } else {
      this.pino.info(message);
    }
  }

  warn(message: string, data?: Record<string, unknown>) {
    if (data) {
      this.pino.warn(redactData(data), message);
    } else {
      this.pino.warn(message);
    }
  }

  error(message: string, data?: Record<string, unknown>) {
    if (data) {
      this.pino.error(redactData(data), message);
    } else {
      this.pino.error(message);
    }
  }

  debug(message: string, data?: Record<string, unknown>) {
    if (data) {
      this.pino.debug(redactData(data), message);
    } else {
      this.pino.debug(message);
    }
  }
}

export function createLogger(context: string): Logger {
  return new Logger(context);
}

/**
 * A logger writing to a custom pino destination, for capturing output in
 * tests.
 * @internal
 */
export function _createLoggerWithStream(
  context: string,
  stream: pino.DestinationStream
): Logger {
  const customBase = pino(
    {
      level: logLevel(),
      formatters: {
        level(label) {
          return { level: label };
        },
      },
      timestamp: false,
    },
    stream
  );
  const instance = new Logger(context);
  (instance as any).pino = customBase.child({ module: context });
  return instance;
}

export { Logger };
export const logger = createLogger("app");
