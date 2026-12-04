import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import {
  PASSWORD,
  hydrationErrors,
  signIn,
  signUp,
  uniqueEmail,
  zoneOnAnotherDay,
} from "./support";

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

  test("matches what the server sent in a browser on another day's clock, and keeps what was typed", async ({
    browser,
  }) => {
    // The list shows a day and a time ago. Written in the browser too,
    // they would read differently here, React would throw the page away
    // to draw it again, and a password typed meanwhile would go with it.
    const far = await browser.newContext({ timezoneId: zoneOnAnotherDay() });
    const visitor = await far.newPage();
    await signIn(visitor, { email, password: NEW_PASSWORD });
    const seen = hydrationErrors(visitor);
    // And its clock runs ahead of the server's, as a slow load makes it:
    // "a few seconds ago" there is minutes ago here.
    await visitor.clock.install({ time: new Date(Date.now() + 5 * 60_000) });

    await visitor.goto("/settings/security");
    await visitor.getByLabel("Current password").fill(NEW_PASSWORD);
    await expect(
      visitor.getByRole("listitem").filter({ hasText: "This device" })
    ).toHaveCount(1);
    await visitor.waitForLoadState("networkidle");

    expect(seen.errors).toEqual([]);
    await expect(visitor.getByLabel("Current password")).toHaveValue(
      NEW_PASSWORD
    );
    await far.close();
  });
});
