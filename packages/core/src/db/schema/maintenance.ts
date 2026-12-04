import { boolean, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * When each scheduled route last ran, one row per route. A cron that
 * stopped firing fails nothing: stale executions keep their holds,
 * trials do not expire, and no request errors. This row is how anyone
 * finds out, through the health check that reads it.
 */
export const maintenanceRuns = pgTable("maintenance_runs", {
  /** The route's own name: `maintenance`, `local-payment-settle`. */
  name: text("name").primaryKey(),
  lastRunAt: timestamp("last_run_at").notNull(),
  /** Whether that run finished every step. */
  ok: boolean("ok").notNull(),
  /** The last run that did, which a failing one leaves as it was. */
  lastOkAt: timestamp("last_ok_at"),
  /** What the run reported: counts and error messages, no user data. */
  summary: jsonb("summary").$type<Record<string, unknown>>(),
});

export type MaintenanceRun = typeof maintenanceRuns.$inferSelect;
