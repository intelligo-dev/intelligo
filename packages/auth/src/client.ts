/**
 * The Better-Auth React client. Import only from "use client" components;
 * server code uses `@intelligo-dev/auth`.
 */

import { createAuthClient } from "better-auth/react";
import type { BetterAuthClientPlugin } from "better-auth/client";
import {
  organizationClient,
  twoFactorClient,
} from "better-auth/client/plugins";

/**
 * A client with a product's own plugins beside the framework's: the
 * client half of a plugin added with `configureAuth`. The product's
 * components use what this returns; the framework's keep `authClient`.
 *
 * No `baseURL`: the client and server share an origin (`/api/auth/*`), so
 * Better-Auth defaults to `window.location.origin`. An absolute URL is
 * blocked by the app's CSP (`connect-src 'self'`) whenever its port differs
 * from the one the app is served on.
 */
export function createIntelligoAuthClient<
  const Plugins extends BetterAuthClientPlugin[] = [],
>(options: { plugins?: Plugins } = {}) {
  return createAuthClient({
    // Providers declared with OAUTH_PROVIDERS need no client plugin: from
    // Better-Auth 1.7 they are social providers, `signIn.social({ provider })`.
    plugins: [
      organizationClient(),
      // The second step of sign-in. No redirect is set: the sign-in form
      // reads `twoFactorRedirect` from the answer and asks for the code
      // in place.
      twoFactorClient(),
      ...((options.plugins ?? []) as Plugins),
    ],
  });
}

export const authClient = createIntelligoAuthClient();

export const { useSession, signIn, signUp, signOut } = authClient;
