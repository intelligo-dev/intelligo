/**
 * Runs before every DOM test file: each test starts from an empty
 * document, and React is told it runs under a test's `act`.
 */

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
});
