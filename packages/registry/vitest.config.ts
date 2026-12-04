import path from "node:path";
import { defineConfig } from "vitest/config";

// tsconfig.json extends the generated, gitignored tsconfig.paths.json,
// and the transform reads it for every test file. Written here as well
// as by `type-check`, so a run that tests without type-checking first
// still loads the suite.
import "./scripts/tsconfig-paths.mjs";

/**
 * Registry source is consumer-owned code, so most of it is proven by
 * the architecture suites and by installing it. What has logic worth
 * pinning on its own — the eve event mapper, the composer's trigger
 * detection — is tested here, from `tests/`, so no test file lands in
 * `base/` where every file must belong to an item.
 */
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      // The one consumer seam the tested hook reads at module load.
      "@/lib/chat-config": path.resolve(
        __dirname,
        "base/chat/lib/chat-config.tsx"
      ),
      // How the chat's components read that seam, and its contract.
      "@/components/chat/chat-seam": path.resolve(
        __dirname,
        "base/chat/components/chat-seam.ts"
      ),
      "@/lib/seams/chat": path.resolve(
        __dirname,
        "base/chat/lib/seams/chat.ts"
      ),
      "@/lib/seams/shell": path.resolve(
        __dirname,
        "base/app-shell/lib/seams/shell.ts"
      ),
      // Pure, and what the preview's tests are about.
      "@/lib/preview-document": path.resolve(
        __dirname,
        "base/ui/document-viewer/preview-document.ts"
      ),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    // `vitest.dom.config.ts` runs these, in a DOM.
    exclude: ["tests/dom/**"],
  },
});
