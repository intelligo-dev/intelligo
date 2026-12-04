/**
 * Who a share link opens for is set once, in the composition root, and
 * read wherever a link is opened. A bundler that loads this module
 * twice gives each copy its own module-scope state, so a mode kept in a
 * `let` is `off` in the copy the root wrote and the default, `public`,
 * in the copy the share page reads: the setting fails open. It is kept
 * in the shared registry instead, which every copy reaches.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(async () => {
  const { setConversationSharing } = await import("./sharing");
  setConversationSharing("public");
});

describe("the conversation sharing mode", () => {
  it("is public until a product says otherwise", async () => {
    const { conversationSharing } = await import("./sharing");
    expect(conversationSharing()).toBe("public");
  });

  it("is the mode the composition root set, in a second copy of the module too", async () => {
    const first = await import("./sharing");
    first.setConversationSharing("off");

    vi.resetModules();
    const second = await import("./sharing");

    expect(second).not.toBe(first);
    expect(second.conversationSharing()).toBe("off");

    second.setConversationSharing("workspace");
    expect(first.conversationSharing()).toBe("workspace");
  });
});
