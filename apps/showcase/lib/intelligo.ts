import "server-only";

/**
 * Your composition root.
 *
 * This file is yours — Intelligo generated it once and will not
 * overwrite it. It is the single place the application wires itself
 * together: which plans exist, which features they grant, and how the
 * execution boundary reaches your billing implementation.
 *
 * Import-side-effect registration is deliberately not used: a
 * registration that silently does not happen looks exactly like one
 * that did.
 */

import {
  billingExecutionPorts,
  ensureBillingSettingsRow,
  ensurePlanRows,
} from "@intelligo-dev/billing";
import { DEFAULT_MARGIN_BP } from "@intelligo-dev/executions/pricing";
import {
  registerActionLimitKeys,
  registerProductFeatures,
  registerProductPlans,
  registerRateLimits,
  registerTeamMemberLimits,
  setDefaultProductSlug,
} from "@intelligo-dev/billing/plans";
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
import {
  createExecutions,
  registerModels,
  type ModelPricing,
} from "@intelligo-dev/executions";
import { nextBackgroundTasks, nextRequestContext } from "@intelligo-dev/next";
import { createLogger } from "@intelligo-dev/core/logger";

import { withSpendBudget } from "./budget";
import { MODELS } from "./models";
import {
  ACTION_LIMIT_KEYS,
  FEATURES,
  PLANS,
  RATE_LIMITS,
  TEAM_MEMBER_LIMITS,
} from "./plans";
import { onWorkspaceCreated } from "./workspace-bootstrap";

/** Identifies your product to the billing engine. */
export const PRODUCT_SLUG = "idea-partner";

/**
 * What your product can be asked to do. Capability strings are your
 * vocabulary — Intelligo only groups and meters them.
 */
export const CAPABILITIES = {
  assistantMessage: "assistant.message",
  chatMessage: "chat.message",
  /** A web search's per-result fee, billed at cost. */
  webSearch: "partner.search",
} as const;

/**
 * The assistant route's stand-in model. Every model id an execution
 * names needs a registered price, or admission refuses it; this one
 * calls no provider, so it is free.
 */
const ECHO_MODEL: ModelPricing = {
  id: "example/echo-1",
  provider: "example",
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
};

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

    // What you bill in. Provider prices are USD, so a USD deployment
    // converts at exactly 1.0; selling in another currency means stating
    // its rate per USD here, in micros. There is no default rate — a
    // framework that guesses one is inventing money. The row is seeded once;
    // an existing row is left alone, because changing the currency under
    // a ledger that holds balances is your decision, not a deploy's.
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

  // Work the framework starts without awaiting — an auth email, a new
  // workspace's bootstrap — keeps running after the response, which a
  // serverless host would otherwise be free to freeze.
  setBackgroundTaskRunner(nextBackgroundTasks);

  // Who invited, removed or promoted whom, who left, who took ownership:
  // a workspace's own security history, in the audit trail.
  setSecurityEventHandler(recordSecurityEvent);

  // What a new user's personal workspace starts with.
  setWorkspaceCreatedHandler(onWorkspaceCreated);

  setDefaultProductSlug(PRODUCT_SLUG);
  registerProductPlans(PRODUCT_SLUG, PLANS);
  registerProductFeatures(PRODUCT_SLUG, FEATURES);
  registerTeamMemberLimits(PRODUCT_SLUG, TEAM_MEMBER_LIMITS);
  registerRateLimits(PRODUCT_SLUG, RATE_LIMITS);
  registerActionLimitKeys(PRODUCT_SLUG, ACTION_LIMIT_KEYS);

  // What each model costs: only the models this deployment runs, so an
  // id it was never meant to bill is refused at admission.
  registerModels(MODELS);
  // The stand-in model of app/api/assistant/route.ts, which calls no
  // provider and so costs nothing. Remove it with the stand-in.
  registerModels([ECHO_MODEL]);
}

// The execution boundary, bound to the billing engine with the
// deployment's spend cap in front: admission holds the run's worst case
// against the cap and then the workspace's allowance, settlement books
// what it cost in both.
export const executions = createExecutions(
  withSpendBudget(billingExecutionPorts())
);
