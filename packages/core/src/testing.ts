/**
 * For an app's own integration tests: which database they may write
 * to, and one raw connection to it for fixtures and assertions.
 *
 * A test suite creates users, deletes workspaces and reads every
 * table. Run by mistake against the database a deployment serves from,
 * that is an incident, so the database is named on purpose and a
 * production process is refused outright.
 *
 * Not part of the package's index: import it from
 * `@intelligo-dev/core/testing`, in tests only.
 */

import type { Client } from "pg";

type Env = Record<string, string | undefined>;

/**
 * The database a test may write to: `TEST_DATABASE_URL`, or
 * `DATABASE_URL` when the process is a test runner's (`VITEST`, or
 * `NODE_ENV=test`), where a suite given one database was given it for
 * this. Throws in production, and when neither applies.
 */
export function testDatabaseUrl(env: Env = process.env): string {
  if (env.NODE_ENV === "production") {
    throw new Error(
      "A test database is refused in production: NODE_ENV is production."
    );
  }
  const named = env.TEST_DATABASE_URL?.trim();
  if (named) return named;
  const underTest = Boolean(env.VITEST) || env.NODE_ENV === "test";
  const own = env.DATABASE_URL?.trim();
  if (underTest && own) return own;
  throw new Error(
    "Set TEST_DATABASE_URL to the database the tests may write to. DATABASE_URL is used only under a test runner."
  );
}

/**
 * Points the framework at the test database, by setting `DATABASE_URL`
 * to it, and returns the URL. Call it before the first framework module
 * that opens a connection is imported.
 */
export function useTestDatabase(env: Env = process.env): string {
  const url = testDatabaseUrl(env);
  env.DATABASE_URL = url;
  return url;
}

let client: Client | undefined;
let connecting: Promise<Client> | undefined;

/**
 * One raw connection to the test database, opened on first use and
 * shared: for inserting a fixture the services have no call for, and
 * for reading a table back in an assertion. `closeTestClient` ends it.
 */
export async function testClient(env: Env = process.env): Promise<Client> {
  if (client) return client;
  connecting ??= (async () => {
    const { Client: PgClient } = await import("pg");
    const opened = new PgClient({ connectionString: testDatabaseUrl(env) });
    await opened.connect();
    client = opened;
    return opened;
  })().finally(() => {
    connecting = undefined;
  });
  return connecting;
}

/** Ends the shared connection; the next `testClient` opens another. */
export async function closeTestClient(): Promise<void> {
  const open = client;
  client = undefined;
  await open?.end();
}
