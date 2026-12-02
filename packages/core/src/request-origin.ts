/**
 * Whether a write that rides on the session cookie came from the app.
 *
 * The cookie is `SameSite=Lax`, which keeps another site from sending
 * it but not another origin of the same site: a page on
 * `www.example.com`, or on any subdomain someone else controls, can
 * POST to `app.example.com` with the reader's session. The browser says
 * where such a request came from, in `Origin`, and that is checked
 * here. Pure, and with no dependency, so a route handler in any package
 * can call it first.
 */

export interface OriginPolicy {
  /**
   * The origin the app is served from, as configured
   * (`NEXT_PUBLIC_APP_URL`); a URL with a path is read as its origin.
   * Null where none is configured: the origin the request was addressed
   * to is taken either way.
   */
  appOrigin: string | null | undefined;
  /** Other origins that may call: an embedded widget's. */
  allowed: readonly string[];
}

export type OriginCheck =
  | { allowed: true }
  /** `origin` is what the request claimed, for the log; null when it sent none. */
  | { allowed: false; origin: string | null };

/** Methods that change nothing, and so are not judged. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function checkRequestOrigin(
  request: Request,
  policy: OriginPolicy
): OriginCheck {
  // A request that names no method is judged as a write.
  const method = (request.method ?? "POST").toUpperCase();
  if (SAFE_METHODS.has(method)) return { allowed: true };

  const origin = request.headers.get("origin");
  if (origin === null) {
    // No Origin: a caller that is not a browser, or a browser on a
    // same-origin request. A browser that withheld it on a cross-site
    // one still says so in its fetch metadata.
    return request.headers.get("sec-fetch-site") === "cross-site"
      ? { allowed: false, origin: null }
      : { allowed: true };
  }

  // Compared whole, as the browser wrote it: scheme, host and port.
  const own = [originOf(policy.appOrigin), originOf(request.url)];
  return own.includes(origin) || policy.allowed.includes(origin)
    ? { allowed: true }
    : { allowed: false, origin };
}
