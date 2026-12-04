/**
 * The only package that imports `next/*`, so every other package runs outside
 * Next. The auth handlers live in `./auth` and the Route Handler guards in
 * `./route` so that binding the request context does not load the configured
 * Better-Auth server instance.
 */

import { headers } from "next/headers";
import { after } from "next/server";

import { createLogger } from "@intelligo-dev/core/logger";
import type {
  BackgroundTaskRunner,
  RequestContextSource,
} from "@intelligo-dev/core/request-context";

/**
 * Reads the current request's headers from Next's request scope.
 *
 * Bind it once, from the composition root:
 *
 *     setRequestContextSource(nextRequestContext);
 */
export const nextRequestContext: RequestContextSource = () => headers();

/**
 * Keeps work the framework starts without awaiting — an auth email, a
 * new workspace's bootstrap, a notification — running after the
 * response, through Next's `after()`. Bind it once, from the
 * composition root:
 *
 *     setBackgroundTaskRunner(nextBackgroundTasks);
 */
export const nextBackgroundTasks: BackgroundTaskRunner = (task) => after(task);

/**
 * What a Server Action returns to its form: the data, or an error
 * message already fit to show. Actions catch their own failures and
 * translate them, so a client branches on `success` instead of catching.
 */
export type ActionResult<T = undefined> =
  { success: true; data: T } | { success: false; error: string };

const GUARD_CODES: ReadonlySet<unknown> = new Set([
  "unauthenticated",
  "no_workspace",
  "forbidden",
]);

/**
 * A refusal from `requireAuth` and its siblings. By name and code, not
 * `instanceof`: importing the class would load the configured auth
 * server, which this entry point must not.
 */
function isGuardRefusal(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "AuthGuardError" &&
    GUARD_CODES.has((error as { code?: unknown }).code)
  );
}

/**
 * The end of a Server Action's `catch`, for an error the action has no
 * copy of its own for: logs it under `scope` with the error itself (its
 * stack and cause; the logger takes secrets out of the text), and
 * returns `message` as the failure. The error's own text never reaches
 * the form.
 *
 *     } catch (error) {
 *       if (isOrderError(error)) return { success: false, error: t(error.code) };
 *       return actionFailure("orders", error, t("errors.generic"));
 *     }
 *
 * A caller the auth guard refused is not a fault and is not logged.
 */
export function actionFailure(
  scope: string,
  error: unknown,
  message: string
): { success: false; error: string } {
  if (!isGuardRefusal(error)) {
    createLogger(scope).error("A server action failed", { error });
  }
  return { success: false, error: message };
}
