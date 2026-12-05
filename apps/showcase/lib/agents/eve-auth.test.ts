import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bearerToken, signPartnerToken, verifyPartnerToken } from "./eve-auth";

const actor = {
  workspaceId: "ws_1",
  userId: "user_1",
  conversationId: "conv_1",
};

describe("partner tokens", () => {
  const saved = process.env.EVE_SERVICE_SECRET;
  beforeEach(() => {
    process.env.EVE_SERVICE_SECRET = "a".repeat(40);
  });
  afterEach(() => {
    process.env.EVE_SERVICE_SECRET = saved;
  });

  it("carries the actor it was signed for", () => {
    expect(verifyPartnerToken(signPartnerToken(actor))).toEqual(actor);
  });

  it("leaves the conversation out when there is none", () => {
    const token = signPartnerToken({ workspaceId: "ws_1", userId: "user_1" });
    expect(verifyPartnerToken(token)).toEqual({
      workspaceId: "ws_1",
      userId: "user_1",
    });
  });

  it("refuses an expired token", () => {
    const token = signPartnerToken(actor, Date.now() - 11 * 60 * 1000);
    expect(verifyPartnerToken(token)).toBeNull();
  });

  it("refuses a token whose actor was changed", () => {
    const [, signature] = signPartnerToken(actor).split(".");
    const forged = Buffer.from(
      JSON.stringify({
        w: "ws_other",
        u: "user_1",
        exp: Math.floor(Date.now() / 1000) + 60,
      })
    ).toString("base64url");
    expect(verifyPartnerToken(`${forged}.${signature}`)).toBeNull();
  });

  it("refuses a token signed with another secret", () => {
    const token = signPartnerToken(actor);
    process.env.EVE_SERVICE_SECRET = "b".repeat(40);
    expect(verifyPartnerToken(token)).toBeNull();
  });

  it("refuses what is not a token", () => {
    expect(verifyPartnerToken("")).toBeNull();
    expect(verifyPartnerToken("abc")).toBeNull();
    expect(verifyPartnerToken("a.b.c")).toBeNull();
  });

  it("reads the bearer token off a request", () => {
    const request = new Request("http://x", {
      headers: { authorization: "Bearer t0k" },
    });
    expect(bearerToken(request)).toBe("t0k");
    expect(bearerToken(new Request("http://x"))).toBeNull();
  });
});
