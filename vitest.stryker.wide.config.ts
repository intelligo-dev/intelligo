import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * The vitest config the second mutation run drives
 * (`stryker.wide.config.mjs`): one flat project, as
 * `vitest.stryker.config.ts` is and for the same reason, holding the
 * unit suites that can kill a mutant in that run's scope.
 */
export default defineConfig({
  resolve: {
    alias: {
      "server-only": path.resolve(__dirname, "./tests/stubs/server-only.ts"),
    },
  },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    globals: true,
    environment: "node",
    setupFiles: [path.resolve(__dirname, "./tests/setup/fast-check.ts")],
    env: { FC_RUNS: "30" },
    include: [
      "packages/auth/src/request-hardening.test.ts",
      "packages/billing/src/rate-limit.test.ts",
      "packages/chat/src/numbers.test.ts",
      "packages/chat/src/number-check.test.ts",
      "packages/chat/src/answering-model.test.ts",
      "packages/chat/src/messages.test.ts",
      "packages/chat/src/elide.test.ts",
      "packages/next/src/csp.test.ts",
    ],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/*.int.test.ts",
      "**/*.integration.test.ts",
    ],
  },
});
