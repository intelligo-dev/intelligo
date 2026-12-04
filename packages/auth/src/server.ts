/**
 * The Better-Auth instance: email + password, optional Google/GitHub OAuth,
 * organizations as workspaces, and the admin plugin for impersonation.
 *
 * It is built on first use, not when this module loads: a product that
 * adds to it calls `configureAuth` from its composition root first, and
 * a build can collect route metadata without the auth secret. The
 * instance reaches the database and the email provider.
 */

import { betterAuth, type BetterAuthOptions } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db } from "@intelligo-dev/core/db";
import {
  users,
  sessions,
  accounts,
  verifications,
  organization as organizationTable,
  member,
  invitation,
  rateLimits,
  twoFactor as twoFactorTable,
} from "@intelligo-dev/core/db/schema";
import {
  ConsoleProvider,
  getEmailProvider,
  sendVerifyEmail,
  sendPasswordResetEmail,
} from "@intelligo-dev/core/email";
import { appUrl } from "@intelligo-dev/core/env";
import { createRegistryRef } from "@intelligo-dev/core/registry";
import { runInBackground } from "@intelligo-dev/core/request-context";

import {
  AUTH_RATE_LIMIT,
  AUTH_RATE_LIMIT_RULES,
  ipAddressOptions,
  SERVICE_ONLY_ADMIN_PATHS,
  SERVICE_ONLY_ORGANIZATION_PATHS,
  SESSION_LIFETIME,
} from "./request-hardening";
import {
  passwordProblem,
  requestRules,
  type PasswordRule,
} from "./request-rules";
import { databaseHooks, type CreateOrganization } from "./server-hooks";
import { FRAMEWORK_PLUGIN_IDS, frameworkPlugins } from "./server-plugins";
import { resolveTrustedOrigins } from "./trusted-origins";

/**
 * The origin this app is served from. `NEXT_PUBLIC_APP_URL` is required, but
 * this module loads before any composition root asserts it, and the
 * absolute links in email still need a concrete host.
 */
const APP_URL = appUrl();

/**
 * Origins the CSRF check accepts. The fallback above must NOT apply here:
 * a guessed port rejects every sign-in. See `resolveTrustedOrigins`.
 */
const TRUSTED_ORIGINS = resolveTrustedOrigins(process.env);

type UserFields = NonNullable<
  NonNullable<BetterAuthOptions["user"]>["additionalFields"]
>;

/**
 * What a product adds to the instance. Everything here arrives beside
 * what the framework sets, never in place of it: its plugins, its
 * database hooks and the `deletedAt` user field stay.
 */
export interface AuthExtension<
  Plugins extends BetterAuthPlugin[] = BetterAuthPlugin[],
  Fields extends UserFields = UserFields,
> {
  /** Better-Auth plugins of the product's own. */
  plugins?: Plugins;
  /**
   * The Drizzle tables behind the models those plugins declare, by model
   * name. The product owns them: they are in its schema and its
   * migrations.
   */
  tables?: Record<string, unknown>;
  /** Laid over the framework's session lifetime, key by key. */
  session?: NonNullable<BetterAuthOptions["session"]>;
  /** Fields of the product's own on the user. */
  user?: { additionalFields?: Fields };
  /**
   * Better-Auth's request hooks. `before` runs after the framework's own
   * rules have passed the request.
   */
  hooks?: BetterAuthOptions["hooks"];
  /**
   * The product's password rule, in place of the framework's: why a new
   * password is refused, or null. Held on sign-up, reset and change.
   */
  passwordRule?: PasswordRule;
}

/**
 * The tables the adapter reads and writes, by Better-Auth model name: a
 * product's plugin tables, then the framework's, which a product's entry
 * of the same name does not replace.
 */
export function adapterTables(
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    ...extra,
    user: users,
    session: sessions,
    account: accounts,
    verification: verifications,
    organization: organizationTable,
    member: member,
    invitation: invitation,
    rateLimit: rateLimits,
    twoFactor: twoFactorTable,
  };
}

/** Sends in the background: the request does not wait for the provider. */
function inBackground(what: string, sending: Promise<unknown>): void {
  runInBackground(
    sending.catch((err) =>
      console.error(`[Auth] Failed to send ${what} email:`, err)
    )
  );
}

function buildAuth<
  Plugins extends BetterAuthPlugin[],
  Fields extends UserFields,
>(extension: AuthExtension<Plugins, Fields>) {
  const createOrganization: CreateOrganization = (input) =>
    (
      auth as unknown as { api: { createOrganization: CreateOrganization } }
    ).api.createOrganization(input);

  return betterAuth({
    // Explicit, so the documented name is the one honoured; AUTH_SECRET is
    // accepted as an alias.
    secret: process.env.BETTER_AUTH_SECRET ?? process.env.AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: adapterTables(extension.tables),
    }),

    baseURL: APP_URL,

    user: {
      additionalFields: {
        ...(extension.user?.additionalFields as Fields),
        // Carried on every session's user, so the guards can tell an
        // account scheduled for deletion without another query. Never
        // settable through the user API.
        deletedAt: { type: "date", required: false, input: false },
      },
    },

    emailAndPassword: {
      enabled: true,
      // Verification is required exactly when a verification email can be
      // sent. Without a provider the link only reaches the server console,
      // so requiring it would lock every new account out — in production
      // as much as in development. `validateEnv` refuses that case in
      // production unless EMAIL_PROVIDER=console.
      requireEmailVerification: !(
        getEmailProvider() instanceof ConsoleProvider
      ),
      // A reset is what a user does when they think someone else has their
      // password: every session open before it ends with it.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        inBackground(
          "password reset",
          sendPasswordResetEmail({
            to: user.email,
            userName: user.name || user.email,
            resetUrl: url,
          })
        );
      },
    },

    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        inBackground(
          "verification",
          sendVerifyEmail({
            to: user.email,
            userName: user.name || user.email,
            verificationUrl: url,
          })
        );
      },
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
    },

    socialProviders: {
      // Each OAuth provider is enabled only when its env vars are set.
      ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: process.env.GOOGLE_CLIENT_ID,
              clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            },
          }
        : {}),

      ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: process.env.GITHUB_CLIENT_ID,
              clientSecret: process.env.GITHUB_CLIENT_SECRET,
            },
          }
        : {}),
    },

    session: extension.session
      ? { ...SESSION_LIFETIME, ...extension.session }
      : SESSION_LIFETIME,

    trustedOrigins: TRUSTED_ORIGINS,

    // Counted in the database rather than per process: a deployment with
    // several instances, or a serverless one that starts a new process per
    // burst, otherwise gives every instance its own allowance of sign-in
    // and reset attempts.
    rateLimit: {
      ...AUTH_RATE_LIMIT,
      customRules: AUTH_RATE_LIMIT_RULES,
      storage: "database",
      modelName: "rateLimit",
    },

    disabledPaths: [
      ...SERVICE_ONLY_ORGANIZATION_PATHS,
      ...SERVICE_ONLY_ADMIN_PATHS,
    ],

    advanced: {
      ipAddress: ipAddressOptions(process.env),
    },

    databaseHooks: databaseHooks(APP_URL, createOrganization),

    hooks: {
      ...extension.hooks,
      before: requestRules(
        extension.passwordRule ?? passwordProblem,
        extension.hooks?.before
      ),
    },

    plugins: [
      ...frameworkPlugins(APP_URL),
      ...((extension.plugins ?? []) as Plugins),
    ],
  });
}

/** The instance as the framework builds it, with nothing added. */
type FrameworkAuth = ReturnType<typeof buildAuth<[], Record<never, never>>>;

/** The instance with a product's plugins and user fields in its types. */
export type ConfiguredAuth<
  Plugins extends BetterAuthPlugin[],
  Fields extends UserFields,
> = ReturnType<typeof buildAuth<Plugins, Fields>>;

// In the shared registry: a second copy of this module would otherwise
// build a second instance, without what the product configured.
const built = createRegistryRef<FrameworkAuth | null>("auth/instance", null);
const extension = createRegistryRef<AuthExtension>("auth/extension", {});

function instance(): FrameworkAuth {
  let current = built.get();
  if (!current) {
    current = buildAuth(extension.get()) as unknown as FrameworkAuth;
    built.set(current);
  }
  return current;
}

/**
 * The Better-Auth instance, built on first use. Typed as the framework
 * builds it; a product that adds plugins uses what `configureAuth`
 * returns, which is this same instance with their types.
 */
export const auth: FrameworkAuth = new Proxy({} as FrameworkAuth, {
  get: (_target, property) => Reflect.get(instance(), property),
  has: (_target, property) => Reflect.has(instance(), property),
  ownKeys: () => Reflect.ownKeys(instance()),
  getOwnPropertyDescriptor: (_target, property) => {
    const descriptor = Reflect.getOwnPropertyDescriptor(instance(), property);
    // A proxy may only report a property its own target lacks as
    // configurable.
    return descriptor && { ...descriptor, configurable: true };
  },
});

/**
 * Adds a product's plugins, session settings, user fields and request
 * hooks to the instance. Call it once, from the composition root, before
 * anything is served; it returns the instance with what was added in its
 * types, for the product's own `lib/auth.ts` to export.
 *
 * Throws for a plugin that takes one of the framework's ids, and, in
 * production, when the instance has already been used: requests served
 * until then ran without what is being added.
 */
export function configureAuth<
  const Plugins extends BetterAuthPlugin[] = [],
  Fields extends UserFields = Record<never, never>,
>(options: AuthExtension<Plugins, Fields>): ConfiguredAuth<Plugins, Fields> {
  const taken = (options.plugins ?? []).find((plugin) =>
    FRAMEWORK_PLUGIN_IDS.includes(plugin.id)
  );
  if (taken) {
    throw new Error(
      `configureAuth: the "${taken.id}" plugin is the framework's own and cannot be replaced.`
    );
  }
  if (built.get() && process.env.NODE_ENV === "production") {
    throw new Error(
      "configureAuth must be called before the first request is served: " +
        "call it from the composition root. The instance has already been used."
    );
  }
  extension.set(options as AuthExtension);
  // Outside production a reloaded module configures again: the next use
  // builds from the new settings.
  built.set(null);
  return auth as unknown as ConfiguredAuth<Plugins, Fields>;
}
