/**
 * Stored rows as the transcript a page renders: a reply that ended
 * early says so again when the conversation reopens.
 */

import { describe, expect, it } from "vitest";

import { lastUserMessage, toUIMessages } from "./messages";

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

  it("keeps a row of each role a transcript shows, and no other", () => {
    expect(
      toUIMessages([
        { id: "m-1", role: "system", parts },
        { id: "m-2", role: "user", parts },
        { id: "m-3", role: "assistant", parts },
        { id: "m-4", role: "", parts },
        { id: "m-5", role: "developer", parts },
      ]).map((m) => m.role)
    ).toEqual(["system", "user", "assistant"]);
  });

  it("drops a row whose parts are not a list", () => {
    expect(
      toUIMessages([
        { id: "m-1", role: "user", parts: JSON.stringify({ type: "text" }) },
        { id: "m-2", role: "user", parts: JSON.stringify("text") },
        { id: "m-3", role: "user", parts: "null" },
      ])
    ).toEqual([]);
  });
});

describe("lastUserMessage", () => {
  const user = { id: "u", role: "user" as const, parts: [] };
  const reply = { id: "a", role: "assistant" as const, parts: [] };

  it("is the last message when the reader wrote it", () => {
    expect(lastUserMessage([reply, user])).toBe(user);
    expect(lastUserMessage([user])).toBe(user);
  });

  it("is nothing when the last message is not the reader's, or there is none", () => {
    expect(lastUserMessage([user, reply])).toBeNull();
    expect(lastUserMessage([])).toBeNull();
  });
});
