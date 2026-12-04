import { render } from "@react-email/components";
import type React from "react";
import { createLogger } from "../logger";
import { hasEmailCopy, resolveEmailCopy, type EmailCopy } from "./copy";
import { getEmailProvider, type EmailTemplateRef } from "./provider";
import { recipientLocale } from "./recipient-locale";

// Recipients go out as `recipientEmail`, which the logger masks in
// production; subjects can carry user-written names, so they stay out.
const log = createLogger("Email");

// Wraps the provider with the deployment's sender (EMAIL_FROM), React Email
// rendering, and up to 3 attempts with exponential backoff (1s, 2s, 4s) on
// 5xx, 429 and network errors. Never throws; returns a result object.

export interface SendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
  /**
   * Defaults to the EMAIL_FROM env var. There is no built-in sender: a
   * provider that needs one refuses the send when neither is set.
   */
  from?: string;
  replyTo?: string;
  /**
   * Provider-neutral template descriptor. Required by template-based
   * providers (Loops); ignored by HTML-capable providers (Resend).
   */
  template?: EmailTemplateRef;
  /**
   * The language to write it in, handed to the product's copy
   * (`setEmailCopy`). Left out, it is the language the recipient chose.
   */
  locale?: string;
}

export interface SendEmailWithComponentParams {
  to: string | string[];
  subject: string;
  /** A React Email component element. Will be rendered to HTML before sending. */
  react: React.ReactElement;
  /**
   * Defaults to the EMAIL_FROM env var. There is no built-in sender: a
   * provider that needs one refuses the send when neither is set.
   */
  from?: string;
  replyTo?: string;
  /**
   * Provider-neutral template descriptor. Required by template-based
   * providers (Loops); ignored by HTML-capable providers (Resend).
   */
  template?: EmailTemplateRef;
  /**
   * The language to write it in, handed to the product's copy
   * (`setEmailCopy`). Left out, it is the language the recipient chose.
   */
  locale?: string;
}

export interface SendEmailResult {
  success: boolean;
  id?: string;
  error?: string;
}

const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 1000;

/**
 * Returns true if the error is a client error (4xx) that should NOT be retried.
 */
function isClientError(error: unknown): boolean {
  if (error && typeof error === "object") {
    const err = error as Record<string, unknown>;

    // 429 is excluded: rate limits are transient and worth retrying.
    if (typeof err.statusCode === "number") {
      return (
        err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 429
      );
    }

    if (typeof err.status === "number") {
      return err.status >= 400 && err.status < 500 && err.status !== 429;
    }

    // Resend SDK error names that indicate client errors
    const name = err.name as string | undefined;
    if (
      name === "validation_error" ||
      name === "missing_required_field" ||
      name === "invalid_api_Key"
    ) {
      return true;
    }
  }

  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The recipient's own language, or null when it cannot be read: an
 * email is not held up, or lost, for want of knowing it.
 */
async function languageOf(to: string | string[]): Promise<string | null> {
  try {
    return await recipientLocale(to);
  } catch (error) {
    log.warn("The recipient's language could not be read", { error });
    return null;
  }
}

/**
 * The product's own words for one of the framework's emails, when a
 * resolver is bound (`setEmailCopy`) and answers for it. A resolver
 * that throws costs the translation, never the email: a password reset
 * goes out in English rather than not at all.
 */
async function productCopy(
  params: SendEmailParams | SendEmailWithComponentParams
): Promise<EmailCopy | null> {
  if (!params.template || !hasEmailCopy()) return null;
  try {
    return await resolveEmailCopy({
      key: params.template.key,
      variables: params.template.variables ?? {},
      to: params.to,
      locale: params.locale ?? (await languageOf(params.to)),
    });
  } catch (error) {
    log.error("The email copy resolver failed; sending the default", {
      template: params.template.key,
      error,
    });
    return null;
  }
}

/**
 * Sends an email through the configured provider, retrying transient
 * failures. Takes raw HTML via `{ html }` or a React Email element via
 * `{ react }`. Never throws: failures return `{ success: false, error }`.
 */
export async function sendEmail(
  params: SendEmailParams | SendEmailWithComponentParams
): Promise<SendEmailResult> {
  try {
    const provider = getEmailProvider();
    const from = params.from ?? (process.env.EMAIL_FROM?.trim() || undefined);

    const recipient = Array.isArray(params.to)
      ? params.to.join(", ")
      : params.to;

    const copy = await productCopy(params);
    const subject = copy?.subject?.trim() ? copy.subject : params.subject;
    const body = copy?.react ?? ("react" in params ? params.react : undefined);

    let html: string;
    if (copy?.html !== undefined && copy.react === undefined) {
      html = copy.html;
    } else if (body !== undefined) {
      try {
        html = await render(body);
      } catch (renderError) {
        const message =
          renderError instanceof Error
            ? renderError.message
            : String(renderError);
        log.error("Failed to render React component", { error: message });
        return { success: false, error: `Template render failed: ${message}` };
      }
    } else {
      html = "html" in params ? params.html : "";
    }

    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const result = await provider.send({
          to: params.to,
          subject,
          html,
          from,
          replyTo: params.replyTo,
          template: params.template,
        });

        return { success: true, id: result.id };
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);

        if (isClientError(error)) {
          log.error("Send failed (client error, not retrying)", {
            recipientEmail: recipient,
            error: message,
          });
          return { success: false, error: message };
        }

        log.warn("Send attempt failed", {
          recipientEmail: recipient,
          attempt,
          maxAttempts: MAX_ATTEMPTS,
          error: message,
        });

        if (attempt < MAX_ATTEMPTS) {
          await delay(BASE_DELAY_MS * Math.pow(2, attempt - 1));
        }
      }
    }

    const finalMessage =
      lastError instanceof Error ? lastError.message : String(lastError);
    log.error("All send attempts failed", {
      recipientEmail: recipient,
      attempts: MAX_ATTEMPTS,
      error: finalMessage,
    });

    return { success: false, error: finalMessage };
  } catch (error) {
    // Catch-all for unexpected errors (e.g., getEmailProvider() failing)
    const message = error instanceof Error ? error.message : String(error);
    log.error("Unexpected error", { error: message });
    return { success: false, error: message };
  }
}
