/**
 * A product writes the framework's emails in its own words and
 * language: a resolver bound from the composition root may replace an
 * email's subject and body, and an email it does not answer for goes
 * out in English as before.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

// The recipient's language is read from the database; here it is given.
const mocks = vi.hoisted(() => ({
  recipientLocale: vi.fn(async (): Promise<string | null> => null),
}));
vi.mock("./recipient-locale", () => ({
  recipientLocale: mocks.recipientLocale,
}));

import { setEmailCopy } from "./copy";
import { sendEmail } from "./send";
import {
  resetEmailProviderCache,
  setEmailProvider,
  type EmailSendParams,
} from "./provider";
import { sendPasswordResetEmail, sendWelcomeEmail } from "./senders";

const sent: EmailSendParams[] = [];

beforeEach(() => {
  sent.length = 0;
  mocks.recipientLocale.mockReset();
  mocks.recipientLocale.mockResolvedValue(null);
  vi.stubEnv("EMAIL_FROM", "hello@example.test");
  setEmailProvider({
    send: async (params) => {
      sent.push(params);
      return { id: `id-${sent.length}` };
    },
  });
});

afterEach(() => {
  setEmailCopy(null);
  setEmailProvider(null);
  resetEmailProviderCache();
  vi.unstubAllEnvs();
});

const welcome = () =>
  sendWelcomeEmail({
    to: "bat@example.test",
    userName: "Bat",
    dashboardUrl: "https://app.example.test/dashboard",
  });

describe("setEmailCopy", () => {
  it("leaves an email as the framework wrote it when nothing is bound", async () => {
    await welcome();

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/^Welcome/);
    expect(sent[0]!.html).toContain("Bat");
  });

  it("is asked with the email's key, its variables and who it goes to", async () => {
    const resolver = vi.fn(() => null);
    setEmailCopy(resolver);

    await welcome();

    expect(resolver).toHaveBeenCalledWith({
      key: "welcome",
      variables: {
        userName: "Bat",
        dashboardUrl: "https://app.example.test/dashboard",
      },
      to: "bat@example.test",
      locale: null,
    });
  });

  it("is told the language the recipient chose, when they have an account", async () => {
    mocks.recipientLocale.mockResolvedValue("mn");
    const resolver = vi.fn(() => null);
    setEmailCopy(resolver);

    await welcome();

    expect(mocks.recipientLocale).toHaveBeenCalledWith("bat@example.test");
    expect(resolver).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "mn" })
    );
  });

  it("takes the language the sender names over the recipient's own", async () => {
    mocks.recipientLocale.mockResolvedValue("mn");
    const resolver = vi.fn(() => null);
    setEmailCopy(resolver);

    await sendEmail({
      to: "bat@example.test",
      subject: "Hello",
      html: "<p>Hello</p>",
      locale: "de",
      template: { key: "welcome", variables: {} },
    });

    expect(resolver).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "de" })
    );
    expect(mocks.recipientLocale).not.toHaveBeenCalled();
  });

  it("does not look the recipient up when no product copy is bound", async () => {
    await welcome();
    expect(mocks.recipientLocale).not.toHaveBeenCalled();
  });

  it("still sends, with no language, when the recipient cannot be looked up", async () => {
    mocks.recipientLocale.mockRejectedValue(new Error("database down"));
    const resolver = vi.fn(() => ({ subject: "Тавтай морил" }));
    setEmailCopy(resolver);

    await welcome();

    expect(resolver).toHaveBeenCalledWith(
      expect.objectContaining({ locale: null })
    );
    expect(sent[0]!.subject).toBe("Тавтай морил");
  });

  it("replaces the subject and the body with the product's", async () => {
    setEmailCopy(({ key, variables }) =>
      key === "welcome"
        ? {
            subject: "Тавтай морил",
            react: React.createElement(
              "p",
              null,
              `Сайн байна уу, ${String(variables.userName)}`
            ),
          }
        : null
    );

    expect((await welcome()).success).toBe(true);

    expect(sent[0]!.subject).toBe("Тавтай морил");
    expect(sent[0]!.html).toContain("Сайн байна уу, Bat");
    expect(sent[0]!.html).not.toContain("Welcome");
    // The provider is still told which email this is.
    expect(sent[0]!.template?.key).toBe("welcome");
  });

  it("takes a subject alone and keeps the framework's body, or the other way round", async () => {
    setEmailCopy(() => ({ subject: "Тавтай морил" }));
    await welcome();
    expect(sent[0]!.subject).toBe("Тавтай морил");
    expect(sent[0]!.html).toContain("Bat");

    setEmailCopy(() => ({ html: "<p>өөрийн бие</p>" }));
    await welcome();
    expect(sent[1]!.subject).toMatch(/^Welcome/);
    expect(sent[1]!.html).toBe("<p>өөрийн бие</p>");
  });

  it("waits for a resolver that looks the recipient's language up", async () => {
    setEmailCopy(async ({ to }) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { subject: `for ${String(to)}` };
    });

    await welcome();

    expect(sent[0]!.subject).toBe("for bat@example.test");
  });

  it("answers for the emails it names and leaves the rest in English", async () => {
    setEmailCopy(({ key }) =>
      key === "welcome" ? { subject: "Тавтай морил" } : undefined
    );

    await sendPasswordResetEmail({
      to: "bat@example.test",
      userName: "Bat",
      resetUrl: "https://app.example.test/reset",
    });

    expect(sent[0]!.subject).not.toBe("Тавтай морил");
    expect(sent[0]!.html).toContain("https://app.example.test/reset");
  });

  it("sends the framework's email when the resolver throws: a broken translation must not lose a password reset", async () => {
    setEmailCopy(() => {
      throw new Error("no such message");
    });

    const result = await sendPasswordResetEmail({
      to: "bat@example.test",
      userName: "Bat",
      resetUrl: "https://app.example.test/reset",
    });

    expect(result.success).toBe(true);
    expect(sent[0]!.html).toContain("https://app.example.test/reset");
  });

  it("ignores an empty subject", async () => {
    setEmailCopy(() => ({ subject: "   " }));
    await welcome();
    expect(sent[0]!.subject).toMatch(/^Welcome/);
  });
});
