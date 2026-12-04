import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // tsconfig.base.json sets `jsx: preserve` for Next.js. The integration
  // suite loads billing whole, which reaches core's email templates.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    globals: true,
    environment: "node",
    setupFiles: [path.resolve(__dirname, "../../tests/setup/fast-check.ts")],
  },
});
