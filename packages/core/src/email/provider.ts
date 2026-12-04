import { Resend } from "resend";

import { createLogger } from "../logger";
import { bindEmailProvider, boundEmailProvider } from "./bound";

const log = createLogger("Email");

// The provider is chosen at runtime from EMAIL_PROVIDER or the API keys set:
//   - ResendProvider sends the rendered React Email HTML.
//   - LoopsProvider sends by template id (Loops accepts no raw HTML).
//   - ConsoleProvider is the development fallback when no key is set.

/**
 * Provider-neutral template descriptor attached to every framework email.
 *
 * HTML-capable providers (Resend) ignore it — they send the rendered HTML.
 * Template-based providers (Loops) require it: `key` is resolved to the
 * provider-side template id and `variables` become the template's dynamic
 * data. Keys are stable framework identifiers, e.g. "verify-email".
 */
export interface EmailTemplateRef {
  key: string;
  variables?: Record<string, string | number>;
}

export interface EmailSendParams {
  to: string | string[];
  subject: string;
  html: string;
  from?: string;
  replyTo?: string;
  template?: EmailTemplateRef;
}

export interface EmailProvider {
  send(params: EmailSendParams): Promise<{ id: string }>;
}

/** Error with an HTTP-ish status code so send.ts can decide retryability. */
function statusError(message: string, statusCode: number): Error {
  const err = new Error(message) as Error & { statusCode?: number };
  err.statusCode = statusCode;
  return err;
}

/** How long one call to a provider may take before it counts as failed. */
const EMAIL_PROVIDER_TIMEOUT_MS = 10_000;

/**
 * `work`, or a retryable 504 once `ms` pass without it settling — so a
 * provider that accepts the connection and never answers fails the
 * attempt instead of holding the request.
 */
async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  what: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(statusError(`${what} timed out after ${ms} ms`, 504)),
      ms
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export class ResendProvider implements EmailProvider {
  private client: Resend;

  constructor(
    apiKey: string,
    private timeoutMs: number = EMAIL_PROVIDER_TIMEOUT_MS
  ) {
    this.client = new Resend(apiKey);
  }

  async send(params: EmailSendParams): Promise<{ id: string }> {
    // A sender is an address on a domain the deployment verified with
    // Resend, which only the deployment knows.
    if (!params.from) {
      throw statusError(
        `No sender for "${params.subject}" — set EMAIL_FROM to an address on a domain verified with Resend, e.g. "Acme <noreply@acme.com>"`,
        400
      );
    }
    const { data, error } = await withTimeout(
      this.client.emails.send({
        from: params.from,
        to: Array.isArray(params.to) ? params.to : [params.to],
        subject: params.subject,
        html: params.html,
        replyTo: params.replyTo,
      }),
      this.timeoutMs,
      "Resend send"
    );

    if (error) {
      const err = new Error(error.message) as Error & { statusCode?: number };
      // Resend error names map to HTTP status categories
      if (
        error.name === "validation_error" ||
        error.name === "missing_required_field"
      ) {
        err.statusCode = 400;
      }
      throw err;
    }

    return { id: data?.id ?? "unknown" };
  }
}

// Loops transactional emails are designed in the Loops dashboard and sent by
// template id — the API accepts no raw HTML and exactly one recipient per
// call. Template keys resolve to ids through (in order):
//   1. the `transactionalIds` map passed to the constructor
//   2. env: LOOPS_TRANSACTIONAL_ID_<KEY> (key upper-snaked,
//      e.g. "verify-email" → LOOPS_TRANSACTIONAL_ID_VERIFY_EMAIL)
// `from`/`replyTo` are ignored — the sender is configured per template in
// Loops itself.

const LOOPS_API_URL = "https://app.loops.so/api/v1/transactional";

export class LoopsProvider implements EmailProvider {
  constructor(
    private apiKey: string,
    private transactionalIds?: Record<string, string>,
    private timeoutMs: number = EMAIL_PROVIDER_TIMEOUT_MS
  ) {}

  private resolveTransactionalId(key: string): string | undefined {
    const mapped = this.transactionalIds?.[key];
    if (mapped) {
      return mapped;
    }
    const envName = `LOOPS_TRANSACTIONAL_ID_${key
      .toUpperCase()
      .replace(/-/g, "_")}`;
    return process.env[envName];
  }

  async send(params: EmailSendParams): Promise<{ id: string }> {
    const template = params.template;
    if (!template) {
      throw statusError(
        `Loops requires a template key (subject: "${params.subject}") — Loops cannot send raw HTML. Use a framework sender or pass { template }.`,
        400
      );
    }

    const transactionalId = this.resolveTransactionalId(template.key);
    if (!transactionalId) {
      throw statusError(
        `No Loops transactional id mapped for template "${template.key}". Set LOOPS_TRANSACTIONAL_ID_${template.key
          .toUpperCase()
          .replace(
            /-/g,
            "_"
          )} or pass a transactionalIds map to LoopsProvider.`,
        400
      );
    }

    const recipients = Array.isArray(params.to) ? params.to : [params.to];

    // Loops accepts one recipient per request. Sequential, so a failure
    // surfaces with normal retry semantics in send.ts.
    for (const email of recipients) {
      const response = await fetch(LOOPS_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          transactionalId,
          email,
          dataVariables: template.variables ?? {},
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        let detail = "";
        try {
          const body = (await response.json()) as {
            message?: string;
            error?: { message?: string };
          };
          detail = body.message ?? body.error?.message ?? "";
        } catch {
          // Non-JSON error body — status code alone is enough
        }
        throw statusError(
          `Loops send failed (${response.status}) for template "${template.key}"${detail ? `: ${detail}` : ""}`,
          response.status
        );
      }
    }

    // Loops returns { success: true } with no message id
    return { id: `loops:${transactionalId}` };
  }
}

/**
 * Sends nothing; logs what it would have sent. Outside production it also
 * logs the links the message carries (`verificationUrl`, `resetUrl`, …),
 * so a development setup without an email provider can still verify an
 * address or reset a password. In production a link in the log would be
 * a credential in the log, so only the recipient and subject are.
 */
export class ConsoleProvider implements EmailProvider {
  async send(params: EmailSendParams): Promise<{ id: string }> {
    const recipient = Array.isArray(params.to)
      ? params.to.join(", ")
      : params.to;

    if (process.env.NODE_ENV === "production") {
      // Masked by the logger; the subject can carry user-written names.
      log.info("Would send (no email provider)", { recipientEmail: recipient });
    } else {
      console.log(
        `[Email] Would send to: ${recipient}, subject: ${params.subject}`
      );
      for (const [key, value] of Object.entries(
        params.template?.variables ?? {}
      )) {
        if (/Url$/.test(key)) console.log(`[Email]   ${key}: ${value}`);
      }
    }

    return { id: `console-${Date.now()}` };
  }
}

export type EmailProviderName = "resend" | "loops" | "console" | "custom";

/**
 * `EMAIL_PROVIDER=custom` before the composition root has bound one, or
 * without it ever doing so: it sends through whatever is bound when the
 * email is sent, and says what is missing when nothing is.
 */
class BoundProvider implements EmailProvider {
  async send(params: EmailSendParams): Promise<{ id: string }> {
    const bound = boundEmailProvider();
    if (!bound) {
      throw statusError(
        "EMAIL_PROVIDER=custom but no provider is bound — call setEmailProvider(provider) from the composition root",
        400
      );
    }
    return bound.send(params);
  }
}

let cachedProvider: EmailProvider | null = null;

/** Test-only: clear the cached provider so env changes take effect. */
export function resetEmailProviderCache(): void {
  cachedProvider = null;
}

/**
 * Bind the provider every framework email is sent through: SES, Postmark,
 * an SMTP relay, anything with a `send`. Called once from the composition
 * root, with `EMAIL_PROVIDER=custom` in the environment: the variable is
 * what tells sign-up, when the auth module loads, that email works and
 * accounts are held for verification. `null` unbinds, back to the
 * environment's choice.
 *
 * A send that throws is tried again, unless the error carries a
 * `statusCode` of 4xx other than 429: that one is final.
 */
export function setEmailProvider(provider: EmailProvider | null): void {
  bindEmailProvider(provider);
}

/**
 * The email provider for this environment, cached after the first call.
 *
 * Priority:
 *   0. the provider bound with `setEmailProvider`, when there is one
 *   1. EMAIL_PROVIDER env var → explicit selection (with API key validation)
 *   2. RESEND_API_KEY → ResendProvider (auto-detect; preferred because it can
 *      send every framework email without per-template setup)
 *   3. LOOPS_API_KEY  → LoopsProvider (auto-detect; needs
 *      LOOPS_TRANSACTIONAL_ID_* mappings for the templates you use)
 *   4. (none)         → ConsoleProvider
 */
export function getEmailProvider(): EmailProvider {
  const bound = boundEmailProvider();
  if (bound) return bound;
  if (cachedProvider) {
    return cachedProvider;
  }

  const explicit = process.env.EMAIL_PROVIDER?.toLowerCase();

  if (explicit) {
    cachedProvider = resolveExplicitProvider(explicit);
    if (cachedProvider) {
      return cachedProvider;
    }
    // Unknown value — warn and fall through to auto-detect
    console.warn(
      `[Email] Unknown EMAIL_PROVIDER="${process.env.EMAIL_PROVIDER}", falling back to auto-detect`
    );
  }

  // Auto-detect from the API keys set
  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey) {
    console.log("[Email] Using Resend provider");
    cachedProvider = new ResendProvider(resendKey);
    return cachedProvider;
  }

  const loopsKey = process.env.LOOPS_API_KEY;
  if (loopsKey) {
    console.log("[Email] Using Loops provider");
    cachedProvider = new LoopsProvider(loopsKey);
    return cachedProvider;
  }

  console.log("[Email] Using console provider (no API key set)");
  cachedProvider = new ConsoleProvider();
  return cachedProvider;
}

/**
 * Resolve an explicit EMAIL_PROVIDER value to a provider instance.
 * Returns null for unknown values so the caller can fall through to auto-detect.
 */
function resolveExplicitProvider(provider: string): EmailProvider | null {
  switch (provider) {
    case "resend": {
      const key = process.env.RESEND_API_KEY;
      if (!key) {
        console.warn(
          "[Email] EMAIL_PROVIDER=resend but RESEND_API_KEY is not set, falling back to console"
        );
        return new ConsoleProvider();
      }
      console.log("[Email] Using Resend provider (explicit)");
      return new ResendProvider(key);
    }
    case "loops": {
      const key = process.env.LOOPS_API_KEY;
      if (!key) {
        console.warn(
          "[Email] EMAIL_PROVIDER=loops but LOOPS_API_KEY is not set, falling back to console"
        );
        return new ConsoleProvider();
      }
      console.log("[Email] Using Loops provider (explicit)");
      return new LoopsProvider(key);
    }
    case "console":
      console.log("[Email] Using console provider (explicit)");
      return new ConsoleProvider();
    case "custom":
      return new BoundProvider();
    default:
      return null;
  }
}
