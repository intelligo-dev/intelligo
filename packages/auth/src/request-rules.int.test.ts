/**
 * The instance's request rules over HTTP: a password that does not meet
 * the rule is refused before an account exists, a product's own rule
 * replaces the framework's, and a product's `before` hook still runs.
 *
 * Runs when TEST_PG_URL is set (Better-Auth needs its database to start).
 */

import { createAuthMiddleware } from "better-auth/api";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const d = process.env.TEST_PG_URL ? describe : describe.skip;

const origin = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
const created: string[] = [];

async function load() {
  vi.resetModules();
  const { createRegistryRef } = await import("@intelligo-dev/core/registry");
  createRegistryRef<unknown>("auth/instance", null).set(null);
  createRegistryRef<unknown>("auth/extension", {}).set({});
  return import("./server");
}

function signUp(
  auth: { handler: (request: Request) => Promise<Response> },
  password: string
) {
  const email = `rules-${created.length}-${process.pid}-${password.length}@example.test`;
  created.push(email);
  return auth.handler(
    new Request(`${origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        // A different address per request: the sign-up limit is per client.
        "x-forwarded-for": `198.51.100.${created.length}`,
      },
      body: JSON.stringify({ name: "Rules Test", email, password }),
    })
  );
}

d("request rules over HTTP (integration)", () => {
  beforeEach(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    const { rateLimits } = await import("@intelligo-dev/core/db/schema");
    await db.delete(rateLimits);
  });

  afterAll(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    const { users } = await import("@intelligo-dev/core/db/schema");
    for (const email of created) {
      await db.delete(users).where(eq(users.email, email));
    }
  });

  it("refuses a sign-up whose password does not meet the rule, and creates nobody", async () => {
    const { auth } = await load();

    const response = await signUp(auth, "password");

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toMatch(/upper-case/);
    const { db } = await import("@intelligo-dev/core/db");
    const { users } = await import("@intelligo-dev/core/db/schema");
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, created[created.length - 1]!));
    expect(rows).toHaveLength(0);
  });

  it("takes a sign-up whose password meets it", async () => {
    const { auth } = await load();
    const response = await signUp(auth, "Rules-Password-1");
    expect(response.status).toBe(200);
  });

  it("holds a product's own rule in place of the framework's", async () => {
    const { auth, configureAuth } = await load();
    configureAuth({
      passwordRule: (password) =>
        password.length < 20 ? "At least 20 characters." : null,
    });

    const short = await signUp(auth, "Rules-Password-1");
    expect(short.status).toBe(400);
    expect(JSON.stringify(await short.json())).toMatch(/20 characters/);

    const long = await signUp(auth, "all lower case but long enough");
    expect(long.status).toBe(200);
  });

  it("runs the product's own before hook after its rules have passed", async () => {
    const { auth, configureAuth } = await load();
    const seen: string[] = [];
    configureAuth({
      hooks: {
        before: createAuthMiddleware(async (ctx) => {
          seen.push(ctx.path);
        }),
      },
    });

    await signUp(auth, "weak");
    expect(seen).toEqual([]);

    await signUp(auth, "Rules-Password-1");
    expect(seen).toEqual(["/sign-up/email"]);
  });
});
