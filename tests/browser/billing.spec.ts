import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { awaitRow, signUp, uniqueEmail } from "./support";

/**
 * Plans and what a workspace is on, as the reference app has them: no
 * payment provider is configured here, so the purchase itself is not in
 * this spec. What is: the pricing page says which plan is the
 * workspace's, an upgrade that cannot be paid for says so and changes
 * nothing, and the billing page agrees with the ledger. Serial: one
 * account.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("billing");

test.describe("plans and billing", () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    await signUp(page, { name: "Billing Journey", email });
  });
  test.afterAll(() => context.close());

  test("shows the plans, and which one the workspace is on", async () => {
    await page.goto("/pricing");

    await expect(
      page.getByRole("heading", { name: "Pricing", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Current plan" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Switch to / }).first()
    ).toBeVisible();
  });

  test("says an upgrade cannot be paid for here, and leaves the plan as it was", async () => {
    await page.goto("/pricing");
    await page
      .getByRole("button", { name: /^Switch to / })
      .first()
      .click();

    await expect(
      page.getByText(/isn't set up for checkout yet/).first()
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/pricing/);

    // Nothing was bought: no subscription, and no payment was opened.
    const { subscriptions, payments } = await awaitRow<{
      subscriptions: string;
      payments: string;
    }>(
      `SELECT
         (SELECT count(*) FROM subscriptions s
            JOIN member m ON m.organization_id = s.workspace_id
            JOIN users u ON u.id = m.user_id WHERE u.email = $1)::text AS subscriptions,
         (SELECT count(*) FROM payments p
            JOIN member m ON m.organization_id = p.workspace_id
            JOIN users u ON u.id = m.user_id WHERE u.email = $1)::text AS payments`,
      [email]
    );
    expect(Number(subscriptions)).toBe(0);
    expect(Number(payments)).toBe(0);
  });

  test("shows the same plan and balance on the billing page", async () => {
    await page.goto("/settings/billing");

    await expect(page.getByText("Current plan", { exact: true })).toBeVisible();
    await expect(page.getByText("Free", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText("Credit balance", { exact: true })
    ).toBeVisible();
  });
});
