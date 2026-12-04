/**
 * The end of a Route Handler's `catch`, for an error the route has no
 * answer of its own for:
 *
 *     } catch (error) {
 *       return errorResponse(error);
 *     }
 *
 * A typed error of the framework's (a guard's refusal, a service's
 * `not_found`, `forbidden`, `invalid_input`…) becomes its status and
 * `{ error: code }`, which a client can switch on and localize. Anything
 * else is logged whole and answered as a 500 that says nothing of what
 * went wrong. An error's own message never reaches the response.
 *
 * Typed errors are told by their name and code, not by `instanceof`, so
 * this imports none of the packages that throw them, and a bundler that
 * loads a package twice does not hide one.
 */

import { createLogger } from "@intelligo-dev/core/logger";

/** The error classes the packages throw for a caller's mistake or a refusal. */
const TYPED_ERRORS: ReadonlySet<string> = new Set([
  "AuthGuardError",
  "WorkspaceServiceError",
  "TeamServiceError",
  "ProfileServiceError",
  "OnboardingServiceError",
  "ConversationServiceError",
  "DocumentServiceError",
  "AttachmentServiceError",
  "IdentityServiceError",
  "BillingServiceError",
  "ExecutionError",
]);

/** A code's status. A typed error's code that is not here is a bad request. */
const STATUS: Readonly<Record<string, number>> = {
  unauthenticated: 401,
  reauthentication_required: 401,
  no_workspace: 403,
  forbidden: 403,
  sharing_off: 403,
  accept_verification_failed: 403,
  email_not_verified: 403,
  // A plan's ceiling, not a malformed request.
  workspace_limit_reached: 403,
  member_limit_reached: 403,
  not_found: 404,
  invitation_not_found: 404,
  session_not_found: 404,
  payment_not_found: 404,
  // The request is well formed and cannot apply to things as they are.
  already_invited: 409,
  already_member: 409,
  last_workspace: 409,
  sole_owner: 409,
  not_scheduled: 409,
  subscription_active: 409,
  request_id_taken: 409,
  restore_expired: 410,
  rate_limited: 429,
  // Not the caller's doing.
  database_error: 500,
  provider_error: 502,
  checkout_unavailable: 503,
};

const CODE = /^[a-z][a-z0-9_]{0,63}$/;

function typedCode(error: unknown): string | null {
  if (!(error instanceof Error) || !TYPED_ERRORS.has(error.name)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && CODE.test(code) ? code : null;
}

/** The JSON response for `error`: its status and `{ error: code }`. */
export function errorResponse(error: unknown): Response {
  const code = typedCode(error);
  if (code === null) {
    createLogger("route").error("A route handler failed", { error });
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
  const status = STATUS[code] ?? 400;
  if (status >= 500) {
    createLogger("route").error("A route handler failed", { error, code });
  }
  return Response.json({ error: code }, { status });
}
