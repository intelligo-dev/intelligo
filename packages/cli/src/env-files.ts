import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

import { findWorkspaceRoot } from "./registry-items.js";

/**
 * The env files a Next.js app reads, in the order it reads them: an
 * earlier file wins, and a variable already set in the shell wins over
 * every file.
 *
 * `migrate` and `doctor` run outside Next, so without this a fresh app
 * whose `DATABASE_URL` lives in `.env.local` — exactly what the
 * quickstart says to do — would fail with "DATABASE_URL is required".
 */
export const ENV_FILES = [".env.local", ".env"] as const;

/**
 * Loads the app's env files into `env`, then — when the app is a member
 * of a pnpm workspace — the workspace root's, for an app whose
 * `next.config` falls back to the repository root's `.env`. Precedence,
 * highest first: the shell, the app's `.env.local`, the app's `.env`,
 * the root's `.env.local`, the root's `.env`. A variable already set is
 * never overridden.
 *
 * Returns the files it read, relative to `root` (`.env.local`,
 * `../../.env`).
 */
export function loadAppEnv(
  root: string,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const dirs = [root];
  const workspaceRoot = findWorkspaceRoot(root);
  if (workspaceRoot && path.resolve(workspaceRoot) !== path.resolve(root)) {
    dirs.push(workspaceRoot);
  }

  const loaded: string[] = [];
  for (const dir of dirs) {
    for (const name of ENV_FILES) {
      const file = path.join(dir, name);
      if (!existsSync(file)) continue;
      const values = parseEnv(readFileSync(file, "utf8"));
      for (const [key, value] of Object.entries(values)) {
        if (env[key] === undefined) env[key] = value;
      }
      loaded.push(path.relative(root, file));
    }
  }
  return loaded;
}

/**
 * Gives a new app the `.env.local` it needs before it can start: the
 * app's `.env.example` as written, with a `BETTER_AUTH_SECRET` generated
 * here, so the one value nobody should invent by hand is already
 * strong and no two apps share it. `DATABASE_URL` names the database the
 * scaffold's `docker-compose.yml` starts, when the app has that file and
 * the example names none, so the app boots with nothing left to fill
 * in; a developer with a database of their own replaces the line.
 *
 * Never replaces a file that is there, whatever it holds: the write
 * fails on an existing path, and that answers false. The file is
 * readable by its owner alone, and is not recorded in the manifest —
 * it is the developer's, and a secret.
 */
/** The database `docker-compose.yml` in the app scaffold starts. */
export const LOCAL_DATABASE_URL =
  "postgres://intelligo:intelligo@localhost:54329/intelligo";

export function writeLocalEnv(appRoot: string): boolean {
  const secret = randomBytes(32).toString("base64");
  const example = path.join(appRoot, ".env.example");
  const SECRET_LINE = /^BETTER_AUTH_SECRET=.*$/m;
  const written = existsSync(example) ? readFileSync(example, "utf8") : "";
  const template = existsSync(path.join(appRoot, "docker-compose.yml"))
    ? written.replace(/^DATABASE_URL=$/m, `DATABASE_URL=${LOCAL_DATABASE_URL}`)
    : written;
  const content = SECRET_LINE.test(template)
    ? template.replace(SECRET_LINE, `BETTER_AUTH_SECRET=${secret}`)
    : `${template}${template && !template.endsWith("\n") ? "\n" : ""}` +
      `${/^DATABASE_URL=/m.test(template) ? "" : "DATABASE_URL=\n"}` +
      `BETTER_AUTH_SECRET=${secret}\n`;
  try {
    writeFileSync(path.join(appRoot, ".env.local"), content, {
      flag: "wx",
      mode: 0o600,
    });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}
