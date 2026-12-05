/**
 * Rules the instance holds on every request, whichever client sends it:
 * a new password meets the password rule, and what only an account's
 * owner may do is refused to an admin acting as them. A form checks the
 * same things for the person typing; this is the check for a request
 * that never saw the form.
 */

import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import type { BetterAuthOptions } from "better-auth";

/** Why a password is refused, or null when it is fine. */
export type PasswordRule = (password: string) => string | null;

/**
 * The framework's password rule, the one its forms state: 8 to 128
 * characters with an upper-case letter, a lower-case one and a digit.
 */
export const passwordProblem: PasswordRule = (password) => {
  if (password.length < 8) return "A password is at least 8 characters.";
  if (password.length > 128) return "A password is at most 128 characters.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) {
    return "A password has an upper-case and a lower-case letter.";
  }
  if (!/\d/.test(password)) return "A password has a number.";
  return null;
};

/** The body field that carries a new password, by the path that sets one. */
const NEW_PASSWORD_FIELD: Record<string, string> = {
  "/sign-up/email": "password",
  "/reset-password": "newPassword",
  "/change-password": "newPassword",
  "/set-password": "newPassword",
};

/**
 * What only the account's owner does: an impersonation acts for a user
 * without being them, and must not leave them locked out or signed out.
 */
const OWNER_ONLY_PATHS: readonly string[] = [
  "/change-password",
  "/set-password",
  "/change-email",
  "/delete-user",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
  "/unlink-account",
];

/** Whether a path is refused to an admin acting as the user. */
export function ownerOnly(path: string): boolean {
  return OWNER_ONLY_PATHS.includes(path);
}

/** Why the request's new password is refused, or null. */
export function newPasswordProblem(
  path: string,
  body: unknown,
  rule: PasswordRule
): string | null {
  const field = NEW_PASSWORD_FIELD[path];
  if (!field) return null;
  const value = (body as Record<string, unknown> | null | undefined)?.[field];
  return typeof value === "string" ? rule(value) : null;
}

type Before = NonNullable<NonNullable<BetterAuthOptions["hooks"]>["before"]>;

/**
 * The `before` hook: the framework's rules, then the product's own hook
 * when it has one.
 */
export function requestRules(rule: PasswordRule, productBefore?: Before) {
  return createAuthMiddleware(async (ctx) => {
    const problem = newPasswordProblem(ctx.path, ctx.body, rule);
    if (problem) throw new APIError("BAD_REQUEST", { message: problem });

    if (ownerOnly(ctx.path)) {
      const current = await getSessionFromCtx(ctx);
      const session = current?.session as
        { impersonatedBy?: string | null } | undefined;
      if (session?.impersonatedBy) {
        throw new APIError("FORBIDDEN", {
          message: "Only the account's owner can do this.",
        });
      }
    }

    return productBefore?.(ctx);
  });
}
