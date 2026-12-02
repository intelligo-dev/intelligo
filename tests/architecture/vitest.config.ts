import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "architecture",
    environment: "node",
    include: ["**/*.test.ts"],
    // A rule here reads the whole tree, parsed; beside every other
    // project on a small machine one such test passes five seconds.
    testTimeout: 30_000,
  },
});
