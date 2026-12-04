import { describe, expect, it } from "vitest";

import {
  CAPABILITIES,
  mapToIntelligo,
  unknownItems,
  unknownSeams,
} from "./build-map";

describe("mapToIntelligo", () => {
  it("names only registry items and seams that exist", () => {
    expect(unknownItems()).toEqual([]);
    expect(unknownSeams()).toEqual([]);
  });

  it("always installs the shell", () => {
    const names = mapToIntelligo([]).items.map((i) => i.name);
    expect(names).toEqual(
      expect.arrayContaining(["app-shell", "settings-shell", "route-error"])
    );
  });

  it("pulls in what a chosen item requires", () => {
    const names = mapToIntelligo(["chat"]).items.map((i) => i.name);
    expect(names).toContain("chat");
    expect(names).toContain("route-error");
  });

  it("writes a create command naming every item, for a safe slug", () => {
    const map = mapToIntelligo([...CAPABILITIES], "Dental Notes!");
    expect(map.commands[0]).toContain("create dental-notes --items ");
    for (const item of map.items) expect(map.commands[0]).toContain(item.name);
  });
});
