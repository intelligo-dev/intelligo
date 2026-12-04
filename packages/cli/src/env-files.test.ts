import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

import { loadAppEnv, writeLocalEnv } from "./env-files.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "intelligo-env-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("loadAppEnv", () => {
  it("reads .env.local before .env, the way Next.js does", () => {
    writeFileSync(path.join(dir, ".env.local"), "DATABASE_URL=local\n");
    writeFileSync(path.join(dir, ".env"), "DATABASE_URL=shared\nOTHER=x\n");
    const env: NodeJS.ProcessEnv = {};
    expect(loadAppEnv(dir, env)).toEqual([".env.local", ".env"]);
    expect(env).toEqual({ DATABASE_URL: "local", OTHER: "x" });
  });

  it("never overrides a variable the shell set", () => {
    writeFileSync(path.join(dir, ".env.local"), "DATABASE_URL=file\n");
    const env: NodeJS.ProcessEnv = { DATABASE_URL: "shell" };
    loadAppEnv(dir, env);
    expect(env.DATABASE_URL).toBe("shell");
  });

  it("is a no-op without env files", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(loadAppEnv(dir, env)).toEqual([]);
    expect(env).toEqual({});
  });

  it("is unchanged outside a workspace: only the app's own files", () => {
    writeFileSync(path.join(dir, ".env"), "DATABASE_URL=app\n");
    const env: NodeJS.ProcessEnv = {};
    expect(loadAppEnv(dir, env)).toEqual([".env"]);
    expect(env).toEqual({ DATABASE_URL: "app" });
  });
});

describe("loadAppEnv inside a pnpm workspace", () => {
  let app: string;
  beforeEach(() => {
    writeFileSync(
      path.join(dir, "pnpm-workspace.yaml"),
      "packages:\n  - apps/*\n"
    );
    app = path.join(dir, "apps", "web");
    mkdirSync(app, { recursive: true });
  });

  it("falls back to the workspace root's .env.local, then .env", () => {
    writeFileSync(path.join(dir, ".env.local"), "DATABASE_URL=root-local\n");
    writeFileSync(
      path.join(dir, ".env"),
      "DATABASE_URL=root\nBETTER_AUTH_SECRET=s\n"
    );
    const env: NodeJS.ProcessEnv = {};
    expect(loadAppEnv(app, env)).toEqual([
      path.join("..", "..", ".env.local"),
      path.join("..", "..", ".env"),
    ]);
    expect(env).toEqual({
      DATABASE_URL: "root-local",
      BETTER_AUTH_SECRET: "s",
    });
  });

  it("lets the app's files win over the root's", () => {
    writeFileSync(path.join(app, ".env"), "DATABASE_URL=app\n");
    writeFileSync(path.join(dir, ".env.local"), "DATABASE_URL=root-local\n");
    writeFileSync(path.join(dir, ".env"), "DATABASE_URL=root\nOTHER=x\n");
    const env: NodeJS.ProcessEnv = {};
    loadAppEnv(app, env);
    expect(env).toEqual({ DATABASE_URL: "app", OTHER: "x" });
  });

  it("lets the shell win over the app and the root", () => {
    writeFileSync(path.join(app, ".env.local"), "DATABASE_URL=app\n");
    writeFileSync(path.join(dir, ".env"), "DATABASE_URL=root\n");
    const env: NodeJS.ProcessEnv = { DATABASE_URL: "shell" };
    loadAppEnv(app, env);
    expect(env.DATABASE_URL).toBe("shell");
  });

  it("ignores the root when the workspace does not include the app", () => {
    const outside = path.join(dir, "tools", "x");
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(dir, ".env"), "DATABASE_URL=root\n");
    const env: NodeJS.ProcessEnv = {};
    expect(loadAppEnv(outside, env)).toEqual([]);
    expect(env).toEqual({});
  });
});

describe("writeLocalEnv", () => {
  const local = () => readFileSync(path.join(dir, ".env.local"), "utf8");
  const EXAMPLE = [
    "# Postgres with the pgvector extension.",
    "DATABASE_URL=",
    "",
    "# At least 32 characters.",
    "BETTER_AUTH_SECRET=",
    "# BETTER_AUTH_SECRET=commented",
    "NEXT_PUBLIC_APP_URL=http://localhost:3000",
    "",
  ].join("\n");

  it("copies .env.example with a secret generated for this app", () => {
    writeFileSync(path.join(dir, ".env.example"), EXAMPLE);

    expect(writeLocalEnv(dir)).toBe(true);

    const values = parseEnv(local());
    expect(values.BETTER_AUTH_SECRET!.length).toBeGreaterThanOrEqual(32);
    // The database is still the developer's to name.
    expect(values.DATABASE_URL).toBe("");
    expect(values.NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
    // Everything else is the example as written, comments included.
    expect(
      local().replace(/^BETTER_AUTH_SECRET=.+$/m, "BETTER_AUTH_SECRET=")
    ).toBe(EXAMPLE);
  });

  it("makes a different secret for every app", () => {
    writeFileSync(path.join(dir, ".env.example"), EXAMPLE);
    const other = mkdtempSync(path.join(tmpdir(), "intelligo-env-"));
    writeFileSync(path.join(other, ".env.example"), EXAMPLE);

    writeLocalEnv(dir);
    writeLocalEnv(other);

    const secret = (root: string) =>
      parseEnv(readFileSync(path.join(root, ".env.local"), "utf8"))
        .BETTER_AUTH_SECRET;
    expect(secret(dir)).not.toBe(secret(other));
    rmSync(other, { recursive: true, force: true });
  });

  it("never touches an env file that is already there", () => {
    writeFileSync(path.join(dir, ".env.example"), EXAMPLE);
    writeFileSync(path.join(dir, ".env.local"), "BETTER_AUTH_SECRET=mine\n");

    expect(writeLocalEnv(dir)).toBe(false);
    expect(local()).toBe("BETTER_AUTH_SECRET=mine\n");
  });

  it("writes the two required variables when the app has no example to copy", () => {
    expect(writeLocalEnv(dir)).toBe(true);

    const values = parseEnv(local());
    expect(Object.keys(values).sort()).toEqual([
      "BETTER_AUTH_SECRET",
      "DATABASE_URL",
    ]);
    expect(values.BETTER_AUTH_SECRET!.length).toBeGreaterThanOrEqual(32);
  });

  describe("with the scaffold's own files", () => {
    const scaffold = path.resolve(__dirname, "..", "templates/app-scaffold");
    const template = (name: string) =>
      readFileSync(path.join(scaffold, name), "utf8");

    it("names the database docker-compose.yml starts, so nothing is left to fill in", () => {
      const compose = template("docker-compose.yml.tpl");
      writeFileSync(
        path.join(dir, ".env.example"),
        template("env.example.tpl")
      );
      writeFileSync(path.join(dir, "docker-compose.yml"), compose);

      writeLocalEnv(dir);

      const url = new URL(parseEnv(local()).DATABASE_URL!);
      // The address in .env.local is the one the compose file serves.
      expect(compose).toContain(`"127.0.0.1:${url.port}:5432"`);
      expect(compose).toContain(`POSTGRES_USER: ${url.username}`);
      expect(compose).toContain(`POSTGRES_PASSWORD: ${url.password}`);
      expect(compose).toContain(`POSTGRES_DB: ${url.pathname.slice(1)}`);
      // The example stays a template.
      expect(template("env.example.tpl")).toMatch(/^DATABASE_URL=$/m);
    });

    it("names no database for an app without the compose file", () => {
      writeFileSync(
        path.join(dir, ".env.example"),
        template("env.example.tpl")
      );

      writeLocalEnv(dir);

      expect(parseEnv(local()).DATABASE_URL).toBe("");
    });
  });

  it("is readable by its owner alone", () => {
    writeLocalEnv(dir);
    expect(statSync(path.join(dir, ".env.local")).mode & 0o077).toBe(0);
  });
});
