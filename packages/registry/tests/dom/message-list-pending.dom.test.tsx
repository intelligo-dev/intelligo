/**
 * Between sending a message and the first chunk of the reply the
 * server authenticates, checks the rate limit, holds the cost and loads
 * the history; on a cold start that is seconds. The thread says a reply
 * is on its way for all of it, where it used to show the reader their
 * own message and a still page.
 */

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  props: {
    pending?: boolean;
    isStreaming?: boolean;
    onRetry?: () => void;
  } = {}
) =>
  renderItem(
    <MessageList
      conversationId="c-1"
      messages={messages}
      isStreaming={props.isStreaming ?? false}
      pending={props.pending}
      onRetry={props.onRetry}
      readOnly
    />,
    { chat: en }
  );

const unansweredRow = () =>
  document.querySelector('[data-slot="message-unanswered"]');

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

describe("MessageList when a message got no reply", () => {
  it("says so and sends the message again when asked", async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    show([asked], { onRetry });

    const row = unansweredRow();
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain(en.message.unanswered);

    await user.click(screen.getByRole("button", { name: en.actions.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the reply is on its way", [asked], { pending: true }],
    ["a reply is streaming", [asked], { isStreaming: true }],
    ["the message was answered", [asked, answered], {}],
  ] as const)("offers nothing while %s", (_when, messages, props) => {
    show([...messages], { ...props, onRetry: vi.fn() });
    expect(unansweredRow()).toBeNull();
  });

  it("offers nothing where the thread cannot send: a shared page, an older version", () => {
    show([asked]);
    expect(unansweredRow()).toBeNull();
  });
});
