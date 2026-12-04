/**
 * Stored rows as the transcript a page renders: a reply that ended
 * early says so again when the conversation reopens.
 */

import { describe, expect, it } from "vitest";

import { toUIMessages } from "./messages";

const parts = JSON.stringify([{ type: "text", text: "Half an ans" }]);

describe("toUIMessages", () => {
  it("gives a finished reply no metadata", () => {
    expect(
      toUIMessages([
        { id: "m-1", role: "assistant", parts },
        { id: "m-2", role: "assistant", parts, stopReason: null },
      ])
    ).toEqual([
      { id: "m-1", role: "assistant", parts: JSON.parse(parts) },
      { id: "m-2", role: "assistant", parts: JSON.parse(parts) },
    ]);
  });

  it("says a reply was cut short, and by what", () => {
    const [aborted, held] = toUIMessages([
      { id: "m-1", role: "assistant", parts, stopReason: "aborted" },
      {
        id: "m-2",
        role: "assistant",
        parts,
        stopReason: "hold_refused",
        stopCode: "spend_cap_reached",
      },
    ]);

    expect(aborted!.metadata).toEqual({ stopReason: "aborted" });
    expect(held!.metadata).toEqual({
      stopReason: "hold_refused",
      stopCode: "spend_cap_reached",
    });
  });

  it("ignores a stop reason it does not know, and a code with no reason", () => {
    const messages = toUIMessages([
      { id: "m-1", role: "assistant", parts, stopReason: "bored" },
      { id: "m-2", role: "assistant", parts, stopCode: "insufficient_credits" },
    ]);

    expect(messages.map((m) => m.metadata)).toEqual([undefined, undefined]);
  });

  it("drops a row that does not parse and a tool row, as before", () => {
    expect(
      toUIMessages([
        { id: "m-1", role: "assistant", parts: "{" },
        { id: "m-2", role: "tool", parts },
        { id: "m-3", role: "user", parts },
      ]).map((m) => m.id)
    ).toEqual(["m-3"]);
  });
});
