/**
 * Runs before every DOM test file: each test starts from an empty
 * document, and React is told it runs under a test's `act`.
 */

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The DOM here offers the Web Animations API and then rejects an
// animation's `finished` promise when its element is removed, which no
// component awaits: a test that unmounts mid-animation would end on an
// unhandled rejection. Without the API the motion library animates on
// its own clock, which a test never waits for either.
delete (Element.prototype as { animate?: unknown }).animate;

afterEach(() => {
  cleanup();
});
