/**
 * A product adds to the Better-Auth instance without replacing it: its
 * own plugins, session settings, user fields and request hooks arrive
 * beside the framework's, and what the framework relies on stays.
 * Building the instance does not open a database connection.
 */

import { createAuthEndpoint } from "better-auth/api";
import type { BetterAuthPlugin } from "better-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A plugin of the product's own, with one endpoint. */
const probe = {
  id: "probe",
  endpoints: {
    probe: createAuthEndpoint("/probe", { method: "GET" }, async (ctx) =>
      ctx.json({ ok: true })
    ),
  },
} satisfies BetterAuthPlugin;

async function load() {
  vi.stubEnv(
    "DATABASE_URL",
    process.env.DATABASE_URL ?? "postgres://user:pass@localhost:5432/db"
  );
  vi.stubEnv("BETTER_AUTH_SECRET", "a".repeat(32));
  vi.resetModules();
  const registry = await import("@intelligo-dev/core/registry");
  registry.createRegistryRef<unknown>("auth/instance", null).set(null);
  registry.createRegistryRef<unknown>("auth/extension", {}).set({});
  return import("./server");
}

const pluginIds = (auth: { options: { plugins?: { id: string }[] } }) =>
  (auth.options.plugins ?? []).map((plugin) => plugin.id);

describe("configureAuth", () => {
  it("builds the framework's instance when the product adds nothing", async () => {
    const { auth } = await load();
    expect(pluginIds(auth)).toEqual(
      expect.arrayContaining(["organization", "admin"])
    );
  });

  it("adds the product's plugins beside the framework's, with their endpoints", async () => {
    const { auth, configureAuth } = await load();

    const configured = configureAuth({ plugins: [probe] });

    expect(pluginIds(auth)).toEqual(
      expect.arrayContaining(["organization", "admin", "probe"])
    );
    // The same instance, typed with the product's plugin.
    expect(typeof configured.api.probe).toBe("function");
    expect(configured.options).toBe(auth.options);
  });

  it("refuses a plugin that would replace one of the framework's", async () => {
    const { configureAuth } = await load();
    expect(() => configureAuth({ plugins: [{ id: "organization" }] })).toThrow(
      /organization/
    );
  });

  it("lays the product's session settings over the framework's", async () => {
    const { auth, configureAuth } = await load();
    const { SESSION_LIFETIME } = await import("./request-hardening");

    configureAuth({ session: { expiresIn: 60 * 60 } });

    expect(auth.options.session).toEqual({
      ...SESSION_LIFETIME,
      expiresIn: 60 * 60,
    });
  });

  it("adds user fields, and keeps its own as it declared it", async () => {
    const { configureAuth } = await load();

    const configured = configureAuth({
      user: {
        additionalFields: {
          school: { type: "string", required: false },
          deletedAt: { type: "date", required: false, input: true },
        },
      },
    });

    const fields = configured.options.user?.additionalFields;
    expect(fields?.school).toEqual({ type: "string", required: false });
    expect(fields?.deletedAt).toMatchObject({ input: false });
  });

  it("gives the adapter the product's plugin tables, and keeps its own", async () => {
    const { adapterTables } = await load();
    const { users } = await import("@intelligo-dev/core/db/schema");
    const passkey = { name: "the product's passkey table" };

    const tables = adapterTables({ passkey, user: { name: "not this one" } });

    expect(tables.passkey).toBe(passkey);
    expect(tables.user).toBe(users);
  });

  it("passes the product's request hooks on", async () => {
    const { auth, configureAuth } = await load();
    const after = vi.fn();

    configureAuth({ hooks: { after } });

    expect(auth.options.hooks?.after).toBe(after);
    // `before` is the framework's rules, which call the product's own.
    expect(auth.options.hooks?.before).toEqual(expect.any(Function));
  });

  it("refuses to be configured once the instance has served, in production", async () => {
    const { auth, configureAuth } = await load();
    void auth.options;
    vi.stubEnv("NODE_ENV", "production");

    expect(() => configureAuth({ plugins: [probe] })).toThrow(
      /before the first request/
    );
  });

  it("builds again from the new settings outside production", async () => {
    const { auth, configureAuth } = await load();
    expect(pluginIds(auth)).not.toContain("probe");

    configureAuth({ plugins: [probe] });

    expect(pluginIds(auth)).toContain("probe");
  });

  it("answers `in` as the instance does, for adapters that ask", async () => {
    const { auth } = await load();
    expect("handler" in auth).toBe(true);
    expect("nothing-of-the-kind" in auth).toBe(false);
  });
});
