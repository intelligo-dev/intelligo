import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { PASSWORD, awaitRow, signUp, uniqueEmail } from "./support";

/**
 * Someone who forgot their password gets back in: asks for a link,
 * follows it, chooses a new password and signs in with it. The old
 * password stops working, and so does a session that was open before.
 * Serial: each step depends on the one before.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("reset");
const NEW_PASSWORD = "Another-Password-1";

test.describe("password reset", () => {
  /** The session that was open before the reset. */
  let before: BrowserContext;
  /** A browser with no session: whoever asks for the link. */
  let fresh: BrowserContext;
  let page: Page;
  let userId: string;

  test.beforeAll(async ({ browser }) => {
    before = await browser.newContext();
    await signUp(await before.newPage(), { name: "Reset Journey", email });
    userId = (
      await awaitRow<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [
        email,
      ])
    ).id;
    fresh = await browser.newContext();
    page = await fresh.newPage();
  });
  test.afterAll(async () => {
    await before.close();
    await fresh.close();
  });

  test("asks for a link, and is told the same thing whether or not the account exists", async () => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/forgot-password/);

    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();

    await expect(
      page.getByText(/If an account exists for that email/)
    ).toBeVisible();
  });

  test("follows the link and chooses a new password", async () => {
    // The link the email carries: there is no inbox here, so its token
    // is read where the server kept it.
    const { identifier } = await awaitRow<{ identifier: string }>(
      `SELECT identifier FROM verifications
        WHERE value = $1 AND identifier LIKE 'reset-password:%'
        ORDER BY created_at DESC LIMIT 1`,
      [userId]
    );
    const token = identifier.slice("reset-password:".length);

    await page.goto(`/reset-password?token=${encodeURIComponent(token)}`);
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Reset password" }).click();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(/Your password was updated/)).toBeVisible();
  });

  test("refuses the old password and takes the new one", async () => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("ends the session that was open before the reset", async () => {
    const stale = await before.newPage();
    await stale.goto("/dashboard");
    await expect(stale).toHaveURL(/\/login/);
  });

  test("takes a link only once", async () => {
    const { n } = await awaitRow<{ n: string }>(
      `SELECT count(*)::text AS n FROM verifications
        WHERE value = $1 AND identifier LIKE 'reset-password:%'`,
      [userId]
    );
    expect(Number(n)).toBe(0);
  });
});
