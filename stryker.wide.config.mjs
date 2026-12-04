// @ts-check

import base from "./stryker.config.mjs";

/**
 * The second mutation run: modules that are not money leaves, yet pure
 * enough that a surviving mutant is a missing assertion — the request
 * hardening in front of sign-in, the rate-limit window arithmetic, the
 * reader of numbers in a reply, which model a turn settles as, the
 * stored transcript's mapping and the content security policy builder.
 *
 * A run of its own, with its own threshold: these suites were not
 * written against mutants, so their score starts lower than the first
 * run's, and folding them in would mean lowering a bar that was set
 * where the money is. `pnpm test:mutation:wide` runs it.
 */

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  ...base,
  vitest: { configFile: "vitest.stryker.wide.config.ts" },
  htmlReporter: { fileName: "reports/mutation-wide/index.html" },
  jsonReporter: { fileName: "reports/mutation-wide/mutation.json" },
  mutate: [
    "packages/auth/src/request-hardening.ts",
    "packages/billing/src/rate-limit.ts",
    "packages/chat/src/numbers.ts",
    "packages/chat/src/answering-model.ts",
    "packages/chat/src/messages.ts",
    "packages/next/src/csp.ts",
  ],
  // `break` sits just under the score the scope holds (76.6), as the
  // first run's does. Raise it with the score; never lower it to make a
  // run pass.
  //
  // Nearly all of the distance to 100 is `numbers.ts`, at 62: the
  // reader of numbers in prose has many spellings its tests name one
  // of. The other five files are between 86 and 99, and what survives
  // in them is equivalent: a `?? []` whose stand-in value matches no
  // model id, a `typeof` guard the list lookup after it repeats, a
  // rethrow of an error the callee never raises, and an optional
  // option's `!== undefined` whose pattern accepts the word itself.
  thresholds: { high: 90, low: 76, break: 75 },
};
