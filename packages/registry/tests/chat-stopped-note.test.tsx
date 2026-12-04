/**
 * A reply the transport ended before the model did says so, and says
 * whose limit it met: the workspace's balance, or the deployment's cap.
 */

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

const { StoppedNote } = await import("../base/chat/components/stopped-note");

const render = (metadata: Record<string, unknown> | undefined) =>
  renderToStaticMarkup(<StoppedNote metadata={metadata} />);

describe("StoppedNote", () => {
  it("renders nothing for a reply that ran to its end", () => {
    expect(render(undefined)).toBe("");
    expect(render({ modelId: "m" })).toBe("");
  });

  it("says the balance ran out when the workspace could not cover the next step", () => {
    const html = render({
      stopReason: "hold_refused",
      stopCode: "insufficient_credits",
    });
    expect(html).toContain("message.stopped.balance");
    expect(html).toContain('data-slot="message-stopped"');
  });

  it("says the app's limit was met, not the reader's, for the deployment's cap", () => {
    const html = render({
      stopReason: "hold_refused",
      stopCode: "spend_cap_reached",
    });
    expect(html).toContain("message.stopped.spendCap");
    expect(html).not.toContain("message.stopped.balance");
  });

  it("says a reply was interrupted when the reader stopped it or left", () => {
    const html = render({ stopReason: "aborted" });
    expect(html).toContain("message.stopped.interrupted");
    expect(html).toContain('data-slot="message-stopped"');
    expect(html).not.toContain("message.stopped.other");
  });

  it("blames nobody when the step could not be held for another reason", () => {
    expect(
      render({ stopReason: "hold_refused", stopCode: "hold_failed" })
    ).toContain("message.stopped.other");
    // A message stored before the code was recorded.
    expect(render({ stopReason: "hold_refused" })).toContain(
      "message.stopped.other"
    );
  });
});
