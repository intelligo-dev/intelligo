/**
 * Next 16 names this file `proxy.ts` (`middleware.ts` still resolves).
 *
 * Optimistic only: it redirects, and never touches the database. Every
 * real check is server-side.
 *
 * It also records the path each request asked for. A server layout
 * cannot see the URL it renders for, and the `(app)` layout needs it to
 * send a reader who must sign in or finish onboarding back to the page
 * they wanted (`?next=`).
 */
import type { NextRequest } from "next/server";
import createIntlMiddleware from "next-intl/middleware";

import { recordRequestedPath } from "@intelligo-dev/auth/edge";

import { routing } from "./i18n/routing";

const intl = createIntlMiddleware(routing);

export default function proxy(request: NextRequest) {
  recordRequestedPath(request);
  return intl(request);
}

export const config = {
  // Run on everything except API routes, the eve agent's routes, Next
  // internals, static assets and the crawler files, which live outside
  // the locale segment.
  matcher: [
    "/((?!api|eve/|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
