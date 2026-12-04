/**
 * The words of the framework's emails, as a seam.
 *
 * The emails the framework sends itself (a welcome, a verification
 * link, a password reset, an invitation, the billing notices) are
 * written in English. A product in another language, or with its own
 * voice, binds a resolver from the composition root: it is asked before
 * each of those emails goes out and may answer with the subject, the
 * body, or both. What it does not answer for is sent as written.
 *
 *     setEmailCopy(async ({ key, variables, locale }) => {
 *       const t = await messagesFor(locale ?? "en");
 *       return key === "welcome"
 *         ? { subject: t.welcome.subject, react: <Welcome {...variables} /> }
 *         : null;
 *     });
 *
 * The resolver is given the language the recipient chose
 * (`users.preferred_language`), or the one the sender named. It is null
 * for an address with no account, such as someone being invited: which
 * language that email is in is the product's to say.
 */

import type React from "react";

import { createRegistryRef } from "../registry";

/** One of the framework's emails, about to be sent. */
export type EmailCopyRequest = {
  /** Which email: `welcome`, `verify-email`, `password-reset`, … */
  key: string;
  /** What the email is about: names, links, amounts. */
  variables: Record<string, string | number>;
  to: string | string[];
  /**
   * The language to write it in: what the sender named, or what the
   * recipient chose. Null when neither is known.
   */
  locale: string | null;
};

/** What replaces the framework's words. A field left out keeps the framework's. */
export type EmailCopy = {
  subject?: string;
  /** The body as a React Email element. */
  react?: React.ReactElement;
  /** The body as HTML, when it is not written with React Email. */
  html?: string;
};

export type EmailCopyResolver = (
  email: EmailCopyRequest
) => EmailCopy | null | undefined | Promise<EmailCopy | null | undefined>;

const resolver = createRegistryRef<EmailCopyResolver | null>(
  "core/email-copy",
  null
);

/** Bind from the composition root; the last call wins, and `null` unbinds. */
export function setEmailCopy(next: EmailCopyResolver | null): void {
  resolver.set(next);
}

/** Whether a product has bound its own copy. */
export function hasEmailCopy(): boolean {
  return resolver.get() !== null;
}

/** The product's copy for `email`, or null when it has none to give. */
export async function resolveEmailCopy(
  email: EmailCopyRequest
): Promise<EmailCopy | null> {
  const resolve = resolver.get();
  if (!resolve) return null;
  return (await resolve(email)) ?? null;
}
