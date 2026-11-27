/**
 * Next.js runs `register()` once per server process, before the first
 * request. Composing here is what lets a page, a Server Action or a
 * Route Handler read a registry — plans, model prices, the request
 * context source — without each of them remembering to compose first.
 * The registries live on `globalThis`, so a bundle that duplicates
 * `lib/intelligo` still sees what this bound.
 *
 * Route Handlers keep their own `composeIntelligo()` call as well: it is
 * idempotent, and a handler invoked from a test or a worker has no
 * instrumentation hook to rely on.
 *
 * `onRequestError` is every error Next.js catches on the server, in a
 * page, a Server Action or a Route Handler. The route-error boundaries
 * report only what reaches the browser; this is where a server failure
 * is seen at all. It logs one line: the route and the error, never the
 * request's headers or cookies. Send it to your error reporter here.
 */
import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { createLogger } = await import("@intelligo-dev/core/logger");
  const failure = error as { message?: unknown; digest?: unknown };
  createLogger("server").error("Request failed", {
    error:
      typeof failure?.message === "string" ? failure.message : String(error),
    digest: typeof failure?.digest === "string" ? failure.digest : undefined,
    method: request.method,
    path: request.path.split("?")[0],
    route: context.routePath,
    routeType: context.routeType,
  });
};

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { composeIntelligo, seedIntelligo } = await import("./lib/intelligo");
    composeIntelligo();
    // The first request finds the plan and billing-settings rows in
    // place. A failure is already logged, and the next request retries.
    await seedIntelligo().catch(() => undefined);
  }
}
