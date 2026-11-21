import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_WORKSPACE_CEILING,
  clearWorkspaceCeiling,
  getWorkspaceCeiling,
  setWorkspaceCeiling,
  workspaceCeilingReached,
} from "./workspace-ceiling";

describe("the workspace ceiling", () => {
  afterEach(clearWorkspaceCeiling);

  it("is five until the composition root sets it", () => {
    expect(getWorkspaceCeiling()).toBe(DEFAULT_WORKSPACE_CEILING);
    expect(DEFAULT_WORKSPACE_CEILING).toBe(5);
    expect(workspaceCeilingReached(4)).toBe(false);
    expect(workspaceCeilingReached(5)).toBe(true);
  });

  it("follows what the composition root sets", () => {
    setWorkspaceCeiling(1);
    expect(workspaceCeilingReached(0)).toBe(false);
    expect(workspaceCeilingReached(1)).toBe(true);

    setWorkspaceCeiling(20);
    expect(workspaceCeilingReached(19)).toBe(false);
    expect(workspaceCeilingReached(20)).toBe(true);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses %s",
    (value) => {
      expect(() => setWorkspaceCeiling(value)).toThrow(/whole number/);
      expect(getWorkspaceCeiling()).toBe(DEFAULT_WORKSPACE_CEILING);
    }
  );
});
