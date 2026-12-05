import { describe, expect, it } from "vitest";

import { describeFounder } from "./founder-profile";

describe("describeFounder", () => {
  it("writes the onboarding answers as one sentence", () => {
    expect(
      describeFounder({
        stage: "one_idea",
        edge: "domain_expert",
        industry: "dental clinics",
      })
    ).toBe(
      "The founder has one idea they want to pressure-test, has worked inside the industry they are building for, knows dental clinics."
    );
  });

  it("ignores answers it does not know", () => {
    expect(describeFounder({ stage: "bogus", edge: "developer" })).toBe(
      "The founder is a developer."
    );
  });

  it("says nothing when nothing was answered", () => {
    expect(describeFounder({})).toBeNull();
  });
});
