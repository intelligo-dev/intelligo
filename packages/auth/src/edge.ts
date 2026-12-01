/**
 * Edge-safe session presence check. Middleware runs where no TCP Postgres
 * driver exists, so it never queries the database: it reads the cookie and
 * picks a redirect. A forged or expired cookie gets past it and is rejected
 * server-side by `requireAuth`/`requireWorkspace`/`requireRole`.
 */

import { getSessionCookie } from "better-auth/cookies";

/**
 * True when the request carries a Better-Auth session cookie.
 *
 * For one thing only: an optional optimistic redirect in a consumer's
 * `proxy.ts` / `middleware.ts`, sending a visitor with no cookie to the
 * login page before the page renders. The scaffold does not use it; its
 * session redirect runs server-side in the `(app)` layout.
 *
 * Presence only — the cookie's signature is NOT verified and no database
 * read happens, so this is never authorization. A forged or expired cookie
 * passes it and is rejected by `requireAuth` and friends, which every
 * layout, action and route handler still calls.
 *
 * @example
 * const intl = createIntlMiddleware(routing);
 * export default function proxy(request: NextRequest) {
 *   const isApp = /^\/(?:[a-z]{2}\/)?dashboard(?:\/|$)/.test(request.nextUrl.pathname);
 *   if (isApp && !hasSessionCookie(request))
 *     return NextResponse.redirect(new URL("/login", request.url));
 *   return intl(request);
 * }
 */
export function hasSessionCookie(request: Request): boolean {
  return getSessionCookie(request) !== null;
}

/**
 * The request header a `proxy.ts` records the asked-for path in, for
 * the server components that render it: a layout cannot see the URL it
 * renders for, and needs it to send a reader back after signing in.
 */
export const REQUESTED_PATH_HEADER = "x-intelligo-path";

const SAME_SITE = "http://same.site";

/**
 * `next` as a path on this site, or null: a full URL, `//host`, a
 * backslash or a control character would let a link send a reader who
 * just signed in to somebody else's site. What is returned is the path
 * as resolved against this site, never the raw input, and the resolved
 * path is held to the same rule as the input.
 */
export function safeReturnPath(next: unknown): string | null {
  if (typeof next !== "string" || !next.startsWith("/")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return null;
  let url: URL;
  try {
    url = new URL(next, SAME_SITE);
  } catch {
    return null;
  }
  if (url.origin !== SAME_SITE) return null;
  if (url.pathname.startsWith("//")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * In `proxy.ts`, before the request goes on: record the path and query
 * it asked for. Always overwritten here, so a client cannot supply it.
 *
 * @example
 * const intl = createIntlMiddleware(routing);
 * export default function proxy(request: NextRequest) {
 *   recordRequestedPath(request);
 *   return intl(request);
 * }
 */
export function recordRequestedPath(request: Request): void {
  const url = new URL(request.url);
  request.headers.set(REQUESTED_PATH_HEADER, `${url.pathname}${url.search}`);
}

/**
 * The path a request asked for, as `recordRequestedPath` recorded it,
 * without its locale prefix: what a redirect to sign-in or onboarding
 * carries as `?next=`. Null when no proxy recorded one, when it is not
 * a path on this site, or when it is the site's root.
 */
export function requestedPath(
  headers: Pick<Headers, "get">,
  locales: readonly string[] = []
): string | null {
  const path = safeReturnPath(headers.get(REQUESTED_PATH_HEADER));
  if (!path) return null;
  const first = path.split(/[/?#]/)[1] ?? "";
  const rest = locales.includes(first)
    ? path.slice(first.length + 1) || "/"
    : path;
  // What is left without the locale is held to the same rule.
  const local = safeReturnPath(rest.startsWith("/") ? rest : `/${rest}`);
  return local === "/" ? null : local;
}

/** `href` carrying `next` as its `?next=`, or `href` alone without one. */
export function withNext(href: string, next: string | null): string {
  if (!next) return href;
  return `${href}${href.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}`;
}

// Re-export for edge routes that reason about workspace roles.
export { type WorkspaceRole } from "./helpers";
