/**
 * `doctor`'s environment check: the variables the app cannot boot
 * without are present, and strong enough that the app's own startup
 * validation will accept them.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

import type { CheckResult } from "./doctor.js";

/** Variables the app cannot boot without. */
const REQUIRED_ENV = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "NEXT_PUBLIC_APP_URL",
];

/** The app's `assertEnv` refuses a shorter BETTER_AUTH_SECRET. */
const MIN_AUTH_SECRET_LENGTH = 32;

/** Env files Next.js reads only for a production build or server. */
const PRODUCTION_ENV_FILES = [".env.production.local", ".env.production"];

const LOCAL_URL = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/;

/**
 * Where a production deployment would get a NEXT_PUBLIC_APP_URL that
 * points at this machine: the environment itself when it says
 * production, or a production env file in the app.
 */
function localAppUrlInProduction(
  root: string,
  env: NodeJS.ProcessEnv
): string | null {
  if (
    env.NODE_ENV === "production" &&
    LOCAL_URL.test(env.NEXT_PUBLIC_APP_URL ?? "")
  ) {
    return "NODE_ENV=production";
  }
  for (const name of PRODUCTION_ENV_FILES) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    const url = parseEnv(readFileSync(file, "utf8")).NEXT_PUBLIC_APP_URL;
    if (url && LOCAL_URL.test(url)) return name;
  }
  return null;
}

/**
 * Required environment: present, and strong enough that the app's own
 * startup validation will accept it.
 */
export function checkEnvironment(
  root: string,
  env: NodeJS.ProcessEnv | Record<string, string | undefined>
): CheckResult[] {
  const results: CheckResult[] = [];
  // The app accepts AUTH_SECRET as Better-Auth's legacy name for the
  // secret, as `validateEnv` does: present, but worth renaming.
  const aliased = !env.BETTER_AUTH_SECRET && Boolean(env.AUTH_SECRET);
  const missing = REQUIRED_ENV.filter(
    (k) => !env[k] && !(k === "BETTER_AUTH_SECRET" && aliased)
  );
  const authSecret = env.BETTER_AUTH_SECRET ?? env.AUTH_SECRET ?? "";
  if (aliased) {
    results.push({
      name: "env",
      status: "warn",
      detail:
        "AUTH_SECRET is set but BETTER_AUTH_SECRET is not — rename it; AUTH_SECRET is a legacy alias",
    });
  }
  const provider = env.EMAIL_PROVIDER?.toLowerCase();
  if (
    env.RESEND_API_KEY?.trim() &&
    provider !== "loops" &&
    provider !== "console" &&
    provider !== "custom" &&
    !env.EMAIL_FROM?.trim()
  ) {
    results.push({
      name: "env",
      status: "warn",
      detail:
        "RESEND_API_KEY is set but EMAIL_FROM is not — every email fails until it names a sender on a domain verified with Resend",
    });
  }
  if (env.NODE_ENV === "production") {
    const appUrl = env.NEXT_PUBLIC_APP_URL?.trim();
    if (appUrl && !appUrl.startsWith("https://")) {
      results.push({
        name: "env",
        status: "warn",
        detail: `NEXT_PUBLIC_APP_URL is ${appUrl}, not https — auth callbacks, email links and secure cookies are built from it`,
      });
    }
    if (env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
      results.push({
        name: "env",
        status: "warn",
        detail: "STRIPE_SECRET_KEY is a test key in production",
      });
    }
  }
  const weakSecret =
    authSecret.length > 0 && authSecret.length < MIN_AUTH_SECRET_LENGTH;
  if (missing.length > 0) {
    results.push({
      name: "env",
      status: "error",
      detail: `Missing: ${missing.join(", ")}`,
    });
  }
  if (weakSecret) {
    results.push({
      name: "env",
      status: "error",
      detail:
        `BETTER_AUTH_SECRET is ${authSecret.length} chars — the app refuses to ` +
        `boot with fewer than ${MIN_AUTH_SECRET_LENGTH}. Generate one with: ` +
        "openssl rand -base64 32",
    });
  }
  if (missing.length === 0 && !weakSecret) {
    results.push({
      name: "env",
      status: "ok",
      detail: `${REQUIRED_ENV.length} required variables present`,
    });
  }
  const localUrlSource = localAppUrlInProduction(root, env);
  if (localUrlSource) {
    results.push({
      name: "env",
      status: "warn",
      detail:
        `NEXT_PUBLIC_APP_URL points at localhost (${localUrlSource}) — auth ` +
        "callbacks and email links are built from it; production needs the " +
        "public https URL",
    });
  }
  return results;
}
