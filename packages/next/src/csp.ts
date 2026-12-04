/**
 * An opt-in Content-Security-Policy for an app built on the framework,
 * sent as `Content-Security-Policy-Report-Only`: the browser reports
 * what the policy would have blocked and blocks nothing. An app reads
 * the reports, adds the hosts its own pages use, and only then sends
 * the same value under the enforcing name.
 *
 * Pure and dependency-free, so `proxy.ts` and `next.config.mjs` can
 * import it.
 */

/** Stripe's hosted checkout and billing portal: where a billing form ends up. */
const STRIPE_FORM_TARGETS = [
  "https://checkout.stripe.com",
  "https://billing.stripe.com",
] as const;

export type ContentSecurityPolicyOptions = {
  /**
   * A fresh, random value for this response. Scripts then run by nonce
   * (with `'strict-dynamic'`, so a script they load runs too) instead of
   * any inline script running. A page must be rendered per request for
   * its scripts to carry one, so this belongs in `proxy.ts`.
   */
  nonce?: string;
  /** Hosts scripts load from, beyond the app's own: an analytics tag. */
  script?: readonly string[];
  /** Hosts a page fetches from or opens a socket to, beyond the app's own. */
  connect?: readonly string[];
  /** Hosts images load from: your sign-in providers' avatars, your attachment store. */
  img?: readonly string[];
  /** Hosts a page embeds in a frame. */
  frame?: readonly string[];
  /** Hosts a form may post or be redirected to, beyond the app and Stripe: a local payment page. */
  formAction?: readonly string[];
  /** Where the browser sends its reports: a route of yours, or a collector's address. */
  reportUri?: string;
  /**
   * True outside production: React's development tooling evaluates
   * strings, which the policy would otherwise report on every page.
   */
  development?: boolean;
};

/** A scheme (`https:`), or a scheme and host with an optional wildcard label, port and path. */
const SOURCE =
  /^(?:[a-z][a-z0-9+.-]*:|[a-z][a-z0-9+.-]*:\/\/(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::(?:\d{1,5}|\*))?(?:\/[A-Za-z0-9\-._~%!$&()+=:@/]*)?)$/;
const NONCE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const REPORT_URI = /^[A-Za-z0-9\-._~%!$&()*+=:@/?#[\]]+$/;

function sources(name: string, given: readonly string[] | undefined): string[] {
  for (const source of given ?? []) {
    if (!SOURCE.test(source)) {
      throw new Error(
        `contentSecurityPolicy: ${name} takes a scheme ("https:") or a host with its scheme ("https://cdn.example.com"), not ${JSON.stringify(source)}.`
      );
    }
  }
  return [...new Set(given ?? [])];
}

/**
 * The header to send, as `next.config.mjs` and `NextResponse` take it:
 *
 *     response.headers.set(policy.key, policy.value);
 *
 * Everything loads from the app itself unless a host is named. Styles
 * may be inline, as the components' are; images, fonts and media may
 * be `data:` or `blob:`; plugins, a foreign `<base>` and framing by
 * another site are refused.
 */
export function contentSecurityPolicy(
  options: ContentSecurityPolicyOptions = {}
): { key: "Content-Security-Policy-Report-Only"; value: string } {
  if (options.nonce !== undefined && !NONCE.test(options.nonce)) {
    throw new Error(
      "contentSecurityPolicy: nonce is a base64 value, with no spaces or punctuation of a policy."
    );
  }
  if (options.reportUri !== undefined && !REPORT_URI.test(options.reportUri)) {
    throw new Error(
      "contentSecurityPolicy: reportUri is one address, with no spaces, commas or semicolons."
    );
  }

  const script = [
    "'self'",
    ...(options.nonce
      ? [`'nonce-${options.nonce}'`, "'strict-dynamic'"]
      : ["'unsafe-inline'"]),
    ...(options.development ? ["'unsafe-eval'"] : []),
    ...sources("script", options.script),
  ];

  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", ...sources("img", options.img)]],
    ["font-src", ["'self'", "data:"]],
    ["media-src", ["'self'", "data:", "blob:"]],
    ["connect-src", ["'self'", ...sources("connect", options.connect)]],
    ["frame-src", ["'self'", ...sources("frame", options.frame)]],
    ["worker-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    [
      "form-action",
      [
        "'self'",
        ...new Set([
          ...STRIPE_FORM_TARGETS,
          ...sources("formAction", options.formAction),
        ]),
      ],
    ],
    ["frame-ancestors", ["'none'"]],
    ...(options.reportUri
      ? ([["report-uri", [options.reportUri]]] as [string, string[]][])
      : []),
  ];

  return {
    key: "Content-Security-Policy-Report-Only",
    value: directives
      .map(([name, values]) => `${name} ${values.join(" ")}`)
      .join("; "),
  };
}
