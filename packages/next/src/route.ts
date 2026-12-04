/**
 * Guards for Route Handlers: each wrapper resolves the caller before the
 * handler runs and answers a failed check itself, as JSON —
 *
 *     export const GET = withRole(["owner", "admin"], async (request, { workspace }) =>
 *       Response.json(await listInvoices(workspace.id))
 *     );
 *
 * `unauthenticated` → 401; `no_workspace` and `forbidden` → 403; the
 * body is `{ "error": <AuthGuardErrorCode> }`. Only the guard's own
 * failure is mapped: whatever the handler throws propagates unchanged,
 * an `AuthGuardError` included, so a bug inside a handler is never
 * reported as an auth failure.
 *
 * A subpath of its own, like `./auth`, because it loads the configured
 * Better-Auth server instance, which binding the request context must
 * not.
 */

import "server-only";

import { timingSafeEqual } from "node:crypto";

import {
  isAuthGuardError,
  requireAuth,
  requireRole,
  requireWorkspace,
  type AuthGuardErrorCode,
  type WorkspaceRole,
} from "@intelligo-dev/auth";
import { requestIdFrom, withLogContext } from "@intelligo-dev/core/logger";

export { errorResponse } from "./error-response";

/** What `requireAuth()` resolves: the session and its user. */
export type AuthContext = Awaited<ReturnType<typeof requireAuth>>;

/** What `requireWorkspace()` resolves: session, user, workspace and membership. */
export type WorkspaceContext = Awaited<ReturnType<typeof requireWorkspace>>;

/**
 * A guarded handler: the request, what the guard resolved, and the
 * Route Handler's own second argument (`{ params }` on a dynamic route).
 */
export type GuardedHandler<Guarded, Context> = (
  request: Request,
  guarded: Guarded,
  context: Context
) => Response | Promise<Response>;

/** The Route Handler a wrapper returns. */
export type RouteHandler<Context> = (
  request: Request,
  context: Context
) => Promise<Response>;

const STATUS: Record<AuthGuardErrorCode, number> = {
  unauthenticated: 401,
  no_workspace: 403,
  forbidden: 403,
};

/** The JSON response for a failed guard. */
export function authErrorResponse(code: AuthGuardErrorCode): Response {
  return Response.json({ error: code }, { status: STATUS[code] });
}

function guarded<Guarded, Context>(
  guard: () => Promise<Guarded>,
  handler: GuardedHandler<Guarded, Context>
): RouteHandler<Context> {
  return (request, context) =>
    underRequestId(request, async () => {
      let resolved: Guarded;
      try {
        resolved = await guard();
      } catch (error) {
        if (isAuthGuardError(error)) return authErrorResponse(error.code);
        throw error;
      }
      return handler(request, resolved, context);
    });
}

/**
 * Runs a route under its request's id, the `x-request-id` it arrived
 * with or a new one, so every line the handler and the code below it
 * log carries it.
 */
function underRequestId(
  request: Request,
  run: () => Response | Promise<Response>
): Promise<Response> {
  return withLogContext({ requestId: requestIdFrom(request.headers) }, run);
}

/** Runs `handler` for a signed-in caller; 401 otherwise. */
export function withAuth<Context = unknown>(
  handler: GuardedHandler<AuthContext, Context>
): RouteHandler<Context> {
  return guarded(requireAuth, handler);
}

/**
 * Runs `handler` for a signed-in caller acting in a workspace; 401
 * without a session, 403 without a workspace. Every query the handler
 * makes filters by `workspace.id`.
 */
export function withWorkspace<Context = unknown>(
  handler: GuardedHandler<WorkspaceContext, Context>
): RouteHandler<Context> {
  return guarded(requireWorkspace, handler);
}

/**
 * Runs `handler` for a member holding one of `roles` in the active
 * workspace; 401 without a session, 403 without a workspace or the role.
 */
export function withRole<Context = unknown>(
  roles: WorkspaceRole[],
  handler: GuardedHandler<WorkspaceContext, Context>
): RouteHandler<Context> {
  return guarded(() => requireRole(roles), handler);
}

/** Constant-time bearer comparison; length is compared too. */
function bearerMatches(header: string | null, secret: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const token = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  if (token.length !== expected.length) return false;
  return timingSafeEqual(token, expected);
}

/**
 * Runs `handler` for a scheduler presenting `Authorization: Bearer
 * $CRON_SECRET` (Vercel Cron sends it itself); 401 otherwise. A secret
 * that is unset or shorter than 32 characters answers 403 to everyone:
 * a scheduled route is never open by misconfiguration.
 */
export function withCronSecret<Context = unknown>(
  handler: RouteHandler<Context>
): RouteHandler<Context> {
  return async (request, context) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) {
      console.error("CRON_SECRET missing or shorter than 32 chars — refusing");
      return new Response("Forbidden", { status: 403 });
    }
    if (!bearerMatches(request.headers.get("authorization"), secret)) {
      return new Response("Unauthorized", { status: 401 });
    }
    return underRequestId(request, () => handler(request, context));
  };
}

/**
 * The answer to a refused execution, the chat route's mapping for any
 * route: 503 for what only the deployment can fix (a model with no
 * registered price, billing not configured, the deployment's spend cap),
 * 402 for what the workspace can fix by paying. A daily spend cap's
 * refusal says when it resets, in `Retry-After` and `retryAfterSeconds`;
 * `now` is what that wait is counted from. The engine's `reason` is
 * English for the log; the caller gets `code` and `reasonCode`.
 */
export function executionRefusalResponse(
  run: {
    code?: string;
    reason?: string;
    retryAt?: Date;
  },
  now: Date = new Date()
): Response {
  const code =
    run.code === "unknown_model"
      ? "MODEL_UNAVAILABLE"
      : run.code === "billing_not_configured"
        ? "BILLING_NOT_CONFIGURED"
        : run.code === "spend_cap_reached"
          ? "SPEND_CAP_REACHED"
          : "QUOTA_EXCEEDED";
  const retryAfterSeconds =
    code === "SPEND_CAP_REACHED" && run.retryAt
      ? Math.max(1, Math.ceil((run.retryAt.getTime() - now.getTime()) / 1000))
      : undefined;
  return Response.json(
    {
      error: code === "QUOTA_EXCEEDED" ? "quota exceeded" : "unavailable",
      code,
      ...(run.code ? { reasonCode: run.code } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    },
    {
      status: code === "QUOTA_EXCEEDED" ? 402 : 503,
      ...(retryAfterSeconds !== undefined
        ? { headers: { "Retry-After": String(retryAfterSeconds) } }
        : {}),
    }
  );
}
