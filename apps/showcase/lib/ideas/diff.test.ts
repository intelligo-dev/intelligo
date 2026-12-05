import { describe, expect, it } from "vitest";

import { diffLines, hunks } from "./diff";

describe("diffLines", () => {
  it("marks what was added, removed and kept", () => {
    const lines = diffLines("a\nb\nc", "a\nB\nc\nd");
    expect(lines.map((l) => `${l.type[0]}${l.content}`)).toEqual([
      "ca",
      "rb",
      "aB",
      "cc",
      "ad",
    ]);
  });

  it("numbers lines on both sides", () => {
    const [kept, , added] = diffLines("x\ny", "x\nz");
    expect(kept).toMatchObject({ oldLine: 1, newLine: 1 });
    expect(added).toMatchObject({ type: "added", newLine: 2 });
  });

  it("finds nothing to show between equal texts", () => {
    expect(hunks(diffLines("same\ntext", "same\ntext"))).toEqual([]);
  });

  it("keeps a little context around each change", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7"].join("\n");
    const after = ["1", "2", "3", "X", "5", "6", "7"].join("\n");
    expect(hunks(diffLines(before, after), 1).map((l) => l.content)).toEqual([
      "3",
      "4",
      "X",
      "5",
    ]);
  });
});
