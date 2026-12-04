/**
 * The second step of sign-in, over HTTP: a person sets an authenticator
 * up, and from then on the password alone does not sign them in.
 *
 * Runs when TEST_PG_URL is set (Better-Auth needs its database to start).
 */

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { totpCode } from "./totp-code";

const d = process.env.TEST_PG_URL ? describe : describe.skip;

const origin = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
const email = `two-factor-${process.pid}-${Date.now()}@example.test`;
const PASSWORD = "Two-Factor-Password-1";

/** A session cookie with a value: a cleared one is set to nothing. */
const SESSION = /session_token=[^;]/;

/** The cookies a response sets, as a request sends them back. */
function cookiesOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function post(path: string, body: unknown, cookie = "") {
  const { auth } = await import("./server");
  return auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    })
  );
}

async function enabled(): Promise<boolean | null> {
  const { db } = await import("@intelligo-dev/core/db");
  const { users } = await import("@intelligo-dev/core/db/schema");
  const [row] = await db
    .select({ on: users.twoFactorEnabled })
    .from(users)
    .where(eq(users.email, email));
  return row?.on ?? null;
}

d("two-factor sign-in over HTTP (integration)", () => {
  let session = "";
  let totpURI = "";
  let backupCodes: string[] = [];

  beforeEach(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    const { rateLimits } = await import("@intelligo-dev/core/db/schema");
    await db.delete(rateLimits);
  });

  beforeAll(async () => {
    // The suites before this one signed accounts up from the same
    // address; their count is not this suite's to be refused by.
    const { db } = await import("@intelligo-dev/core/db");
    const { rateLimits } = await import("@intelligo-dev/core/db/schema");
    await db.delete(rateLimits);

    const response = await post("/sign-up/email", {
      name: "Two Factor",
      email,
      password: PASSWORD,
    });
    expect(response.status).toBe(200);

    // A deployment with an email provider signs nobody in until their
    // address is verified, and one without does at once. Verified here
    // and signed in, the suite reads the same under both.
    const { users } = await import("@intelligo-dev/core/db/schema");
    await db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.email, email));
    const signedIn = await post("/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(signedIn.status).toBe(200);
    session = cookiesOf(signedIn);
    expect(session).toMatch(SESSION);
  });

  afterAll(async () => {
    const { db } = await import("@intelligo-dev/core/db");
    const { users } = await import("@intelligo-dev/core/db/schema");
    await db.delete(users).where(eq(users.email, email));
  });

  it("asks for the password before it shows a secret", async () => {
    const response = await post(
      "/two-factor/enable",
      { password: "Not-The-Password-1" },
      session
    );
    expect(response.status).toBe(400);
    expect(await enabled()).toBe(false);
  });

  it("gives a secret and backup codes, and is not on until a code proves the app has it", async () => {
    const response = await post(
      "/two-factor/enable",
      { password: PASSWORD },
      session
    );
    expect(response.status).toBe(200);
    ({ totpURI, backupCodes } = (await response.json()) as {
      totpURI: string;
      backupCodes: string[];
    });
    expect(totpURI).toMatch(/^otpauth:\/\/totp\//);
    expect(backupCodes.length).toBeGreaterThan(0);
    expect(await enabled()).toBe(false);

    const wrong = await post(
      "/two-factor/verify-totp",
      { code: "000000" },
      session
    );
    expect(wrong.status).toBe(401);
    expect(await enabled()).toBe(false);

    const right = await post(
      "/two-factor/verify-totp",
      { code: totpCode(totpURI) },
      session
    );
    expect(right.status).toBe(200);
    expect(await enabled()).toBe(true);
  });

  it("no longer signs in on the password alone", async () => {
    const response = await post("/sign-in/email", {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
    expect(cookiesOf(response)).not.toMatch(SESSION);
  });

  it("signs in with the password and then a code", async () => {
    const first = await post("/sign-in/email", { email, password: PASSWORD });
    const pending = cookiesOf(first);

    const wrong = await post(
      "/two-factor/verify-totp",
      { code: "000000" },
      pending
    );
    expect(wrong.status).toBe(401);
    expect(cookiesOf(wrong)).not.toMatch(SESSION);

    const second = await post(
      "/two-factor/verify-totp",
      { code: totpCode(totpURI) },
      pending
    );
    expect(second.status).toBe(200);
    expect(cookiesOf(second)).toMatch(SESSION);
  });

  it("signs in with a backup code, once", async () => {
    const code = backupCodes[0]!;
    const first = await post("/sign-in/email", { email, password: PASSWORD });
    const used = await post(
      "/two-factor/verify-backup-code",
      { code },
      cookiesOf(first)
    );
    expect(used.status).toBe(200);
    expect(cookiesOf(used)).toMatch(SESSION);

    const again = await post("/sign-in/email", { email, password: PASSWORD });
    const reused = await post(
      "/two-factor/verify-backup-code",
      { code },
      cookiesOf(again)
    );
    expect(reused.status).toBe(401);
  });

  it("turns off with the password, and the password signs in again", async () => {
    const first = await post("/sign-in/email", { email, password: PASSWORD });
    const second = await post(
      "/two-factor/verify-totp",
      { code: totpCode(totpURI) },
      cookiesOf(first)
    );
    const off = await post(
      "/two-factor/disable",
      { password: PASSWORD },
      cookiesOf(second)
    );
    expect(off.status).toBe(200);
    expect(await enabled()).toBe(false);

    const plain = await post("/sign-in/email", { email, password: PASSWORD });
    expect(cookiesOf(plain)).toMatch(SESSION);
  });
});
