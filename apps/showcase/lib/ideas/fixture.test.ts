import { describe, expect, it } from "vitest";

import { IdeaCardSchema } from "./card";
import { fixtureCard } from "./fixture";

describe("fixtureCard", () => {
  it("titles the card after what was asked, not the instruction", () => {
    expect(
      fixtureCard("Small businesses. Write the card for agency client reports")
        .title
    ).toBe("Agency client reports");
    expect(fixtureCard("Validate this: an AI for dentists").title).toBe(
      "An AI for dentists"
    );
  });

  it("names something even from an empty brief", () => {
    expect(fixtureCard("write the card").title).toBe("Untitled idea");
  });

  it("is a valid card", () => {
    expect(() => IdeaCardSchema.parse(fixtureCard("dentists"))).not.toThrow();
  });
});
