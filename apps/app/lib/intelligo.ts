import "server-only";

/**
 * The reference application's composition root.
 *
 * Deliberately the same shape as a real product's: register the product's
 * plans and features, tell the billing engine which product it is
 * serving, and bind the execution boundary's ports. If this file has
 * to do anything a product's does not — or reach into a package's
 * internals to do it — that is a boundary defect worth fixing in the
 * package rather than working around here.
 */

import {
  createBillingExecutions,
  ensureBillingSettingsRow,
  ensurePlanRows,
} from "@intelligo-dev/billing";
import { DEFAULT_MARGIN_BP } from "@intelligo-dev/executions/pricing";
import {
  registerProductFeatures,
  registerProductPlans,
  registerTeamMemberLimits,
  setDefaultProductSlug,
} from "@intelligo-dev/billing/plans";
import { setMaintenanceCadence } from "@intelligo-dev/admin";
import { recordSecurityEvent } from "@intelligo-dev/audit";
import {
  setSecurityEventHandler,
  setWorkspaceCreatedHandler,
} from "@intelligo-dev/auth";
import { assertEnv } from "@intelligo-dev/core/env";
import {
  setBackgroundTaskRunner,
  setRequestContextSource,
} from "@intelligo-dev/core/request-context";
import { DEFAULT_MODELS, registerModels } from "@intelligo-dev/executions";
import { nextBackgroundTasks, nextRequestContext } from "@intelligo-dev/next";
import { createLogger } from "@intelligo-dev/core/logger";

import {
  REFERENCE_FEATURES,
  REFERENCE_PLANS,
  REFERENCE_TEAM_MEMBER_LIMITS,
} from "./plans";
import { onWorkspaceCreated } from "./workspace-bootstrap";

export const PRODUCT_SLUG = "reference";

export const CAPABILITIES = {
  /** One turn of the generic assistant. */
  assistantMessage: "assistant.message",
} as const;

const log = createLogger("Intelligo");

let composed = false;

export function composeIntelligo(): void {
  if (!composed) {
    // Set first, so a registration that composes does not recurse; put
    // back when binding throws, so the next call binds again instead of
    // running on with nothing registered.
    composed = true;
    try {
      bind();
    } catch (error) {
      composed = false;
      throw error;
    }
  }
  // Every call checks the seed, so a database that was unreachable at
  // boot is seeded by the first request after it comes back.
  seedIntelligo().catch((error: unknown) => {
    log.error("Seeding the plan and billing-settings rows failed", {
      error,
    });
  });
}

let seeding: Promise<void> | undefined;

/**
 * Writes the rows the registrations imply, and resolves once they
 * exist. Both writes are idempotent upserts, so processes that boot
 * together are safe; callers share one promise, and a failure clears
 * it so the next call tries again.
 */
export function seedIntelligo(): Promise<void> {
  seeding ??= Promise.all([
    // The plans table is a copy of the catalogue: a subscription row
    // references its plan there, so the rows exist before the first
    // checkout rather than being seeded by a migration.
    ensurePlanRows(),

    // What this deployment bills in. There is no default rate: provider
    // prices are USD, so a USD deployment converts at exactly 1.0, and
    // one selling in another currency states its own rate here. Seeds the
    // settings row once; an existing row is left alone, because changing
    // the currency under a ledger that already holds balances is an
    // operator's decision, not a deploy's.
    ensureBillingSettingsRow({
      currency: "USD",
      usdRateMicros: 1_000_000,
      marginBp: DEFAULT_MARGIN_BP,
    }),
  ]).then(
    () => undefined,
    (error: unknown) => {
      seeding = undefined;
      throw error;
    }
  );
  return seeding;
}

function bind(): void {
  // Fail on the first request rather than on the first query: a
  // missing DATABASE_URL or auth secret is a configuration error, not
  // something to discover deep inside a handler.
  assertEnv();

  // Where the framework reads the incoming request's headers from.
  // Only this line knows the app is a Next.js one; `@intelligo-dev/auth`
  // asks `@intelligo-dev/core/request-context` and stays usable from a
  // worker or a test.
  setRequestContextSource(nextRequestContext);

  // This deployment's host runs a cron once a day (vercel.json), so the
  // maintenance health check is told to expect that, not the five
  // minutes it expects of an app with users.
  setMaintenanceCadence(24 * 60 * 60_000);

  // Work the framework starts without awaiting — an auth email, a new
  // workspace's bootstrap — keeps running after the response, which a
  // serverless host would otherwise be free to freeze.
  setBackgroundTaskRunner(nextBackgroundTasks);

  // What a new user's personal workspace starts with.
  setWorkspaceCreatedHandler(onWorkspaceCreated);

  // Who invited, removed or promoted whom, who left, who took ownership:
  // a workspace's own security history, in the audit trail.
  setSecurityEventHandler(recordSecurityEvent);

  setDefaultProductSlug(PRODUCT_SLUG);
  registerProductPlans(PRODUCT_SLUG, REFERENCE_PLANS);
  registerProductFeatures(PRODUCT_SLUG, REFERENCE_FEATURES);
  registerTeamMemberLimits(PRODUCT_SLUG, REFERENCE_TEAM_MEMBER_LIMITS);

  // What each model costs. The catalogue the framework ships is data,
  // not a default: nothing self-registers, so a deployment always knows
  // which prices it is billing against, and can register its own
  // contracted rates — or a model the framework has never heard of.
  registerModels(DEFAULT_MODELS);
  // The assistant route's stub, which calls no provider: registered at
  // no cost, since admission refuses any id without a price.
  registerModels([
    {
      id: "reference/echo-1",
      provider: "reference",
      model: "echo-1",
      displayName: "Echo (no provider)",
      costPerMInputTokens: 0,
      costPerMOutputTokens: 0,
      maxOutputTokens: 1_000,
      capabilities: {
        thinking: false,
        toolCall: false,
        vision: false,
        webSearch: false,
        codeExec: false,
      },
    },
  ]);
}

// The execution boundary, bound to the billing engine: admission
// reserves the worst-case cost atomically, settlement records usage and
// deducts credits, reconcile() can tell a committed charge from none.
// Pass a port to replace one.
export const executions = createBillingExecutions();
