/**
 * One Drizzle handle, two drivers: `pg` (node-postgres) for ordinary
 * Postgres URLs, and `neon-serverless` (Neon's WebSocket driver) for Neon
 * URLs.
 *
 * Neon's HTTP driver is deliberately not an option: it has no session, so
 * `db.transaction()` throws, and quota admission (`pg_advisory_xact_lock` +
 * reservation insert) and usage settlement are transactions.
 *
 * `INTELLIGO_DB_DRIVER=pg | neon-serverless` forces a driver, for a
 * Neon-compatible proxy or a self-hosted Postgres whose hostname happens to
 * match.
 *
 * Columns declared without a name map to snake_case (`workspaceId` →
 * `workspace_id`), the same rule the scaffold's `drizzle.config.ts` gives
 * drizzle-kit, so a consumer table reads through this handle as generated.
 *
 * The client is created on first access so `next build` can collect route
 * metadata without DATABASE_URL; a missing URL throws on the first query.
 *
 * The pool waits a bounded time for a connection, so an exhausted pool
 * fails requests instead of hanging the process. No session settings are
 * sent at connect: a transaction pooler (PgBouncer, Neon's `-pooler` host)
 * can refuse a startup parameter it does not know. `DATABASE_POOL_MAX` sizes it (default 10). An
 * idle connection the server drops is logged, not thrown: an unhandled
 * pool error would end the process with every request in flight.
 */

import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePostgres } from "drizzle-orm/node-postgres";
import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import pkg from "pg";
const { Pool } = pkg;
import { createLogger } from "../logger";
import { createRegistryRef } from "../registry";
import * as schema from "./schema";

const log = createLogger("db");

export type DbDriver = "pg" | "neon-serverless";

/** The database handle, on whichever driver the connection string selects. */
export type Db =
  ReturnType<typeof drizzleNeon> | ReturnType<typeof drizzlePostgres>;

/** What `db.transaction(async (tx) => …)` hands its callback. */
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * The handle or an open transaction. A write that takes one can be made
 * part of the caller's own transaction: a product's row and the job,
 * or the notification, that goes with it are then kept or undone
 * together.
 */
export type DbExecutor = Db | DbTransaction;

const options = { schema, casing: "snake_case" } as const;

// The one pool, in the shared registry: a second copy of this module
// would otherwise open a second pool against a database sized for one.
const cached = createRegistryRef<Db | null>("core/db", null);

/** Connection settings both drivers' pools take. */
export function poolOptions(
  env: Record<string, string | undefined> = process.env
) {
  const max = Number(env.DATABASE_POOL_MAX);
  return {
    max: Number.isInteger(max) && max > 0 ? max : 10,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 10_000,
  };
}

function onPoolError(error: Error) {
  // Through the logger: a driver's error can quote the connection
  // string, and the logger takes credentials out of an error's text.
  log.error("An idle database connection failed", { error });
}

/**
 * The pool listens for errors only on idle connections. A connection
 * lost while a query holds it rejects that query, and also emits
 * `error` on the connection, which with no listener is an uncaught
 * exception. This listener keeps it from being one; the rejected query
 * carries the failure, and an idle connection's error still reaches
 * `onPoolError`.
 */
function ignoreConnectionError() {}

function watchConnections(pool: {
  on(
    event: "connect",
    listener: (client: {
      on(event: "error", listener: () => void): unknown;
    }) => void
  ): unknown;
}) {
  pool.on("connect", (client) => client.on("error", ignoreConnectionError));
}

/**
 * Which driver a connection string gets. Pure, so the rule is testable
 * without a database: an explicit `INTELLIGO_DB_DRIVER` wins; otherwise
 * Neon hosts (`neon.tech`) and Neon endpoint ids (`@ep-…`) take the
 * WebSocket driver and everything else takes node-postgres.
 */
export function selectDriver(url: string, override?: string): DbDriver {
  if (override === "pg" || override === "neon-serverless") return override;
  if (override) {
    throw new Error(
      `INTELLIGO_DB_DRIVER must be "pg" or "neon-serverless", got "${override}". ` +
        `(neon-http is not supported: it cannot run transactions.)`
    );
  }
  const isNeon = url.includes("neon.tech") || url.includes("@ep-");
  return isNeon ? "neon-serverless" : "pg";
}

function initDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not defined. Please set it in your .env file."
    );
  }

  const driver = selectDriver(url, process.env.INTELLIGO_DB_DRIVER);

  if (driver === "neon-serverless") {
    // The WebSocket driver needs a WebSocket implementation. Node 22+
    // has one globally; older runtimes must install `ws` and assign
    // `neonConfig.webSocketConstructor` themselves before first use.
    if (!neonConfig.webSocketConstructor && typeof WebSocket !== "undefined") {
      neonConfig.webSocketConstructor = WebSocket;
    }
    const pool = new NeonPool({ connectionString: url, ...poolOptions() });
    pool.on("error", onPoolError);
    watchConnections(pool);
    console.log("📊 Database: Neon (serverless, WebSocket)");
    return drizzleNeon(pool, options);
  }

  const pool = new Pool({ connectionString: url, ...poolOptions() });
  pool.on("error", onPoolError);
  watchConnections(pool);
  console.log("📊 Database: PostgreSQL");
  return drizzlePostgres(pool as any, options);
}

function resolveDb(): Db {
  const existing = cached.get();
  if (existing) return existing;
  const created = initDb();
  cached.set(created);
  return created;
}

// Proxy keeps the ergonomic `db.select()...` shape for all call
// sites while deferring actual driver instantiation to first access.
// `next build` never touches these handlers, so module load is
// env-independent; first real request materializes the client.
export const db: Db = new Proxy({} as Db, {
  get(_target, prop, receiver) {
    const real = resolveDb();
    const value = Reflect.get(real, prop, receiver);
    return typeof value === "function" ? value.bind(real) : value;
  },
}) as Db;
