import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { send, signUp, uniqueEmail } from "./support";

/**
 * The app on a phone: a touch screen 390 points wide. Nothing runs off
 * the side of the screen, the navigation opens from its button, and a
 * reply's actions are there without a pointer to hover with. Serial:
 * one account, signed up on the phone.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("phone");
const WIDTH = 390;

/** How far the page can be scrolled sideways; 0 when it fits. */
const sidewaysScroll = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );

test.describe("on a phone", () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      viewport: { width: WIDTH, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 3,
    });
    page = await context.newPage();
    await signUp(page, { name: "Phone Journey", email });
  });
  test.afterAll(() => context.close());

  for (const path of [
    "/dashboard",
    "/chat",
    "/usage",
    "/artifacts",
    "/summaries",
    "/settings/profile",
    "/settings/workspace",
    "/settings/team",
    "/settings/billing",
    "/settings/privacy",
  ]) {
    test(`${path} fits the screen`, async () => {
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
    });
  }

  test("opens the navigation from its button and goes somewhere with it", async () => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();

    const nav = page.getByRole("dialog");
    await expect(nav.getByRole("link", { name: "Chat" })).toBeVisible();
    await nav.getByRole("link", { name: "Chat" }).click();

    await expect(page).toHaveURL(/\/chat/);
    // The sheet is out of the way once it has been used.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("sends a message and shows the reply's actions without a hover", async () => {
    await page.goto("/chat");
    await send(page, "hello from a phone");
    await expect(page.getByText('You said: "hello from a phone"')).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByRole("button", { name: "Stop generating" })
    ).toHaveCount(0, { timeout: 30_000 });

    // No pointer has been near it: a touch screen has none to hover with.
    const copy = page.getByRole("button", { name: "Copy" }).last();
    await expect(copy).toBeVisible();
    expect(
      Number(await copy.evaluate((el) => getComputedStyle(el).opacity))
    ).toBeGreaterThan(0.5);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
  });
});
