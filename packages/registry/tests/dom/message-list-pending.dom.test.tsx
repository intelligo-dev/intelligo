/**
 * Between sending a message and the first chunk of the reply the
 * server authenticates, checks the rate limit, holds the cost and loads
 * the history; on a cold start that is seconds. The thread says a reply
 * is on its way for all of it, where it used to show the reader their
 * own message and a still page.
 */

import { screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";

import en from "../../base/chat/messages/en.json";
import { renderItem } from "./render";

// Server actions: in a browser these are calls to the server.
vi.mock("@/actions/chat", () => ({
  saveMessageAsArtifact: async () => ({ success: true }),
  voteMessage: async () => ({ success: true }),
}));

const { MessageList } = await import("../../base/chat/components/message-list");

const asked: UIMessage = {
  id: "m-1",
  role: "user",
  parts: [{ type: "text", text: "What is our refund window?" }],
};
const answered: UIMessage = {
  id: "m-2",
  role: "assistant",
  parts: [{ type: "text", text: "Thirty days from delivery." }],
};

const show = (
  messages: UIMessage[],
  props: { pending?: boolean; isStreaming?: boolean } = {}
) =>
  renderItem(
    <MessageList
      conversationId="c-1"
      messages={messages}
      isStreaming={props.isStreaming ?? false}
      pending={props.pending}
      readOnly
    />,
    { chat: en }
  );

const pendingRow = () =>
  document.querySelector('[data-slot="message-pending"]');

describe("MessageList while a reply is on its way", () => {
  it("says so under the reader's message, where a screen reader hears it", () => {
    show([asked], { pending: true });

    const row = pendingRow();
    expect(row).not.toBeNull();
    expect(row!.getAttribute("role")).toBe("status");
    expect(row!.textContent).toContain(en.message.thinking);
    expect(screen.getByText("What is our refund window?")).toBeTruthy();
  });

  it("says nothing once the reply has a row of its own", () => {
    show([asked, answered], { pending: true });
    expect(pendingRow()).toBeNull();
  });

  it("says nothing for a thread that is at rest", () => {
    show([asked]);
    expect(pendingRow()).toBeNull();
    show([asked, answered]);
    expect(pendingRow()).toBeNull();
  });
});
