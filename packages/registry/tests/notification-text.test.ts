/**
 * A notification is shown in the reader's language: its title and
 * message come from the messages by its type, filled from what the
 * notification recorded, and the text stored with it is what shows when
 * the messages have nothing for it.
 */

import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { notificationText } from "../base/notifications/lib/notification-text";
import en from "../base/notifications/messages/en.json";
import mn from "../base/notifications/messages/mn.json";

const translator = (locale: string, messages: typeof en) =>
  createTranslator({ locale, messages, onError: () => {} }) as never;

const money = (micros: number, currency: string) =>
  `${currency} ${(micros / 1_000_000).toFixed(2)}`;

const quota = {
  type: "quota_warning_80",
  title: "Allowance Warning",
  message: "stored English text",
  metadata: {
    workspaceName: "Acme",
    percentageUsed: 80,
    usedMicros: 8_000_000,
    allowanceMicros: 10_000_000,
    currency: "USD",
  },
};

describe("notificationText", () => {
  it("writes a built-in notification from the messages, with its amounts", () => {
    expect(notificationText(quota, translator("en", en), money)).toEqual({
      title: "Allowance Warning",
      message:
        'Your workspace "Acme" has used USD 8.00 of its USD 10.00 monthly allowance (80%).',
    });
  });

  it("writes it in the reader's language", () => {
    const text = notificationText(quota, translator("mn", mn), money);
    expect(text.title).not.toBe("Allowance Warning");
    expect(text.message).toContain("Acme");
    expect(text.message).toContain("USD 8.00");
    expect(text.message).toMatch(/[Ѐ-ӿ]/);
  });

  it.each([
    [
      "quota_warning_100",
      { workspaceName: "Acme", allowanceMicros: 1, currency: "USD" },
    ],
    [
      "trial_warning_20",
      {
        workspaceName: "Acme",
        creditsRemaining: 200,
        totalCredits: 1000,
        percentageRemaining: 20,
      },
    ],
    ["trial_depleted", { workspaceName: "Acme" }],
    ["payment_failed", { workspaceName: "Acme", amount: "$20.00" }],
    [
      "team_member_joined",
      { memberName: "Bat", memberEmail: "bat@example.test" },
    ],
  ])("has words for %s in both languages", (type, metadata) => {
    for (const [locale, messages] of [
      ["en", en],
      ["mn", mn],
    ] as const) {
      const text = notificationText(
        { type, title: "stored title", message: "stored message", metadata },
        translator(locale, messages),
        money
      );
      expect(text.title).not.toBe("stored title");
      expect(text.message).not.toBe("stored message");
      expect(text.message).not.toMatch(/[{}]/);
    }
  });

  it("shows what was stored for a type the messages do not name", () => {
    expect(
      notificationText(
        {
          type: "digest_ready",
          title: "Your digest is ready",
          message: "Three things happened this week.",
          metadata: null,
        },
        translator("en", en),
        money
      )
    ).toEqual({
      title: "Your digest is ready",
      message: "Three things happened this week.",
    });
  });

  it("shows what was stored when the notification lacks what the message needs", () => {
    // An older row, written before its metadata carried the amounts.
    const text = notificationText(
      { ...quota, metadata: { workspaceName: "Acme" } },
      translator("en", en),
      money
    );
    expect(text.message).toBe("stored English text");
    expect(text.title).toBe("Allowance Warning");
  });
});
