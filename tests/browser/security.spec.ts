import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { PASSWORD, signIn, signUp, uniqueEmail } from "./support";

/**
 * An account's own security page: it lists where the account is signed
 * in, ends another session, and changes the password, which signs every
 * other browser out. Serial: one account in two browsers.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("security");
const NEW_PASSWORD = "Another-Password-2";

test.describe("security settings", () => {
  let here: BrowserContext;
  let elsewhere: BrowserContext;
  let page: Page;
  let other: Page;

  test.beforeAll(async ({ browser }) => {
    here = await browser.newContext();
    page = await here.newPage();
    await signUp(page, { name: "Security Journey", email });
    elsewhere = await browser.newContext();
    other = await elsewhere.newPage();
    await signIn(other, { email, password: PASSWORD });
  });
  test.afterAll(async () => {
    await here.close();
    await elsewhere.close();
  });

  test("is reached from the settings tabs and lists both sessions, this one marked", async () => {
    await page.goto("/settings/profile");
    await page.getByRole("tab", { name: "Security" }).click();
    await expect(page).toHaveURL(/\/settings\/security/);

    const sessions = page.getByRole("listitem").filter({ hasText: "Active" });
    await expect(sessions).toHaveCount(2);
    await expect(sessions.first()).toContainText("This device");
    await expect(sessions.nth(1)).not.toContainText("This device");
  });

  test("ends the other session, which is then signed out", async () => {
    await page
      .getByRole("listitem")
      .filter({ hasText: "Active" })
      .nth(1)
      .getByRole("button", { name: "Sign out" })
      .click();

    await expect(page.getByText("That session was signed out.")).toBeVisible();
    await expect(
      page.getByText("This is the only place your account is signed in.")
    ).toBeVisible();

    await other.goto("/dashboard");
    await expect(other).toHaveURL(/\/login/);
  });

  test("refuses a new password that does not meet the rule, and a wrong current one", async () => {
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("weak");
    await page.getByLabel("Confirm new password").fill("weak");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByRole("alert").first()).toContainText(
      "at least 8 characters"
    );

    await page.getByLabel("Current password").fill("Not-My-Password-9");
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByRole("alert").first()).toContainText(
      "The current password is not right."
    );
  });

  test("changes the password: this browser stays in, another is signed out, and the new one signs in", async () => {
    // A second session again, to be ended by the change.
    await signIn(other, { email, password: PASSWORD });

    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText(/Your password was changed/)).toBeVisible();

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);

    await other.goto("/dashboard");
    await expect(other).toHaveURL(/\/login/);
    await signIn(other, { email, password: NEW_PASSWORD });
  });
});
