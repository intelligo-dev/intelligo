import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { totpCode } from "../../packages/auth/src/totp-code";
import {
  PASSWORD,
  clearRateLimits,
  fillUntilEnabled,
  signUp,
  uniqueEmail,
} from "./support";

/**
 * Two-step sign-in, from setting an authenticator up to signing in with
 * its code and with a backup code, and turning it off. The spec plays
 * the authenticator app: it works the code out from the key the page
 * shows. Serial: one account.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("two-factor");

/** Fills the email and password and submits: the page asks for a code next. */
async function passwordStep(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByText("Enter the 6-digit code from your authenticator app.")
  ).toBeVisible();
}

test.describe("two-step sign-in", () => {
  let context: BrowserContext;
  let page: Page;
  let key = "";
  let backupCodes: string[] = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    await signUp(page, { name: "Two Step", email });
  });
  test.afterAll(() => context.close());
  test.beforeEach(clearRateLimits);

  test("is set up with the password, a key for the app and a code from it", async () => {
    await page.goto("/settings/security");
    await expect(page.getByText("Two-step sign-in is off.")).toBeVisible();

    const setUp = page.getByRole("button", { name: "Set up" });
    await fillUntilEnabled(
      [[page.getByLabel("Your password"), PASSWORD]],
      setUp
    );
    await setUp.click();

    key = (await page.getByTestId("two-factor-key").innerText()).trim();
    backupCodes = await page
      .getByTestId("two-factor-backup-codes")
      .getByRole("listitem")
      .allInnerTexts();
    expect(key.length).toBeGreaterThan(15);
    expect(backupCodes.length).toBeGreaterThan(0);

    // A wrong code leaves it off.
    await page
      .getByLabel("Enter the 6-digit code the app shows")
      .fill("000000");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("alert").first()).toContainText(
      "That code is not right"
    );

    await clearRateLimits();
    await page
      .getByLabel("Enter the 6-digit code the app shows")
      .fill(totpCode(key));
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(
      page.getByText("Two-step sign-in is on.").first()
    ).toBeVisible();
  });

  test("then asks for a code after the password, and refuses a wrong one", async ({
    browser,
  }) => {
    const fresh = await browser.newContext();
    const visitor = await fresh.newPage();
    await passwordStep(visitor);

    // The password alone reaches nothing.
    const probe = await fresh.newPage();
    await probe.goto("/dashboard");
    await expect(probe).toHaveURL(/\/login/);
    await probe.close();

    await visitor.getByLabel("Code", { exact: true }).fill("000000");
    await visitor.getByRole("button", { name: "Verify" }).click();
    await expect(visitor.getByRole("alert").first()).toContainText(
      "That code is not right"
    );

    await clearRateLimits();
    await visitor.getByLabel("Code", { exact: true }).fill(totpCode(key));
    await visitor.getByRole("button", { name: "Verify" }).click();
    await expect(visitor).toHaveURL(/\/dashboard/);
    await fresh.close();
  });

  test("signs in with a backup code when the phone is not to hand", async ({
    browser,
  }) => {
    const fresh = await browser.newContext();
    const visitor = await fresh.newPage();
    await passwordStep(visitor);

    await visitor.getByRole("button", { name: "Use a backup code" }).click();
    await visitor.getByLabel("Backup code").fill(backupCodes[0]!);
    await visitor.getByRole("button", { name: "Verify" }).click();

    await expect(visitor).toHaveURL(/\/dashboard/);
    await fresh.close();
  });

  test("is turned off with the password, and the password signs in again", async ({
    browser,
  }) => {
    await page.goto("/settings/security");
    await expect(page.getByText("Two-step sign-in is on.")).toBeVisible();
    const turnOff = page.getByRole("button", { name: "Turn off" });
    await fillUntilEnabled(
      [[page.getByLabel("Your password"), PASSWORD]],
      turnOff
    );
    await turnOff.click();
    await expect(
      page.getByText("Two-step sign-in is off.").first()
    ).toBeVisible();

    const fresh = await browser.newContext();
    const visitor = await fresh.newPage();
    await visitor.goto("/login");
    await visitor.getByLabel("Email").fill(email);
    await visitor.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await visitor.getByRole("button", { name: "Sign in" }).click();
    await expect(visitor).toHaveURL(/\/dashboard/);
    await fresh.close();
  });
});
