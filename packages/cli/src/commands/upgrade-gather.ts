/**
 * Runs the checks `intelligo upgrade` composes into its plan, for the
 * app at `appRoot`. Each is a command of its own elsewhere; here they
 * are asked in one go, and one that cannot answer (no database, no
 * registry in this CLI) leaves its step unknown rather than failing
 * the plan.
 */

import { resolveMigrationsDir } from "../migrations-dir.js";
import { resolveRegistryDir } from "../registry-bundle.js";
import { readRegistryCatalogue } from "../registry-items.js";
import { checkDeprecations } from "./doctor-deprecations.js";
import { checkPackageVersions } from "./doctor-versions.js";
import { migrateCheck, migrateState } from "./migrate-check.js";
import { SCHEMA_PROBE_SQL } from "./migrate.js";
import {
  installedFrameworkVersion,
  selectItems,
  syncCheck,
  type SyncContext,
  type SyncReport,
} from "./sync.js";
import { upgradeCheck, type UpgradeCheckOptions } from "./upgrade-check.js";
import {
  buildUpgradePlan,
  type UpgradePlan,
  type UpgradePlanInputs,
} from "./upgrade-plan.js";

/**
 * What `migrate --check` would find; null with no database to ask, no
 * chain to compare, or a database that did not answer.
 */
async function pendingMigrations(
  appRoot: string,
  url: string | undefined
): Promise<UpgradePlanInputs["migrations"]> {
  const migrationsDir = resolveMigrationsDir(appRoot);
  if (!url || !migrationsDir) return null;
  const { Client } = await import("pg");
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    const hashes = async (sql: string) =>
      (await client.query<{ hash: string }>(sql)).rows;
    const result = await migrateCheck(migrationsDir, hashes);
    const probe = await client.query<{ rel: string | null }>(SCHEMA_PROBE_SQL);
    return {
      state: migrateState(result, probe.rows[0]?.rel != null),
      pending: result.pending,
    };
  } catch {
    return null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** What `sync --check` would find; null with nothing to compare. */
function pagesAgainstRegistry(
  appRoot: string,
  templatesDir: string,
  frameworkVersion: string
): SyncReport | null {
  const registryDir = resolveRegistryDir(templatesDir);
  if (!registryDir) return null;
  const context: SyncContext = {
    appRoot,
    registryDir,
    requires: readRegistryCatalogue(templatesDir).requires,
    frameworkVersion,
  };
  const selection = selectItems([], context);
  return selection.ok ? syncCheck(selection.items, context) : null;
}

export async function gatherUpgradePlan(options: {
  cliVersion: string;
  /** Skip the database: its step reads as unknown. */
  offline: boolean;
  /** `DATABASE_URL`, when the environment has one. */
  databaseUrl: string | undefined;
  upgrade: UpgradeCheckOptions;
}): Promise<UpgradePlan> {
  const { appRoot, templatesDir } = options.upgrade;
  return buildUpgradePlan({
    cliVersion: options.cliVersion,
    installedVersion: installedFrameworkVersion(appRoot),
    versionChecks: checkPackageVersions(appRoot),
    migrations: options.offline
      ? null
      : await pendingMigrations(appRoot, options.databaseUrl),
    pages: pagesAgainstRegistry(appRoot, templatesDir, options.cliVersion),
    files: upgradeCheck(options.upgrade),
    deprecations: checkDeprecations(appRoot),
  });
}
