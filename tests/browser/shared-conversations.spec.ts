import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { awaitRow, send, signUp, uniqueEmail, withDatabase } from "./support";

/**
 * A workspace's owner sees the conversations it has shared and takes a
 * link back. Serial: one account, one conversation.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("shared");

test.describe("shared conversations", () => {
  let context: BrowserContext;
  let page: Page;
  let conversationId: string;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    await signUp(page, { name: "Sharing Owner", email });
    await page.goto("/chat");
    await send(page, "a conversation to share");
    await expect(
      page.getByText('You said: "a conversation to share"')
    ).toBeVisible({ timeout: 30_000 });
    conversationId = (
      await awaitRow<{ id: string }>(
        `SELECT c.id FROM conversations c
           JOIN users u ON u.id = c.user_id WHERE u.email = $1`,
        [email]
      )
    ).id;
  });
  test.afterAll(() => context.close());

  test("shows no card while the workspace has shared nothing", async () => {
    await page.goto("/settings/workspace");
    await expect(
      page.getByRole("heading", { name: "Workspace settings", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Shared conversations")).toHaveCount(0);
  });

  test("lists a shared conversation with who shared it, and stops sharing it", async () => {
    // What the share dialog does, without driving it: that is the
    // journey's to cover.
    await withDatabase((client) =>
      client.query(
        `UPDATE conversations SET visibility = 'public', share_token = $2 WHERE id = $1`,
        [conversationId, `token-${Date.now()}`]
      )
    );

    await page.goto("/settings/workspace");
    const row = page
      .getByRole("listitem")
      .filter({ hasText: "Shared by Sharing Owner" });
    await expect(row).toHaveCount(1);

    await row.getByRole("button", { name: "Stop sharing" }).click();
    await expect(
      page.getByText("That conversation is no longer shared.")
    ).toBeVisible();
    await expect(page.getByText("Shared conversations")).toHaveCount(0);

    const { visibility, share_token: token } = await awaitRow<{
      visibility: string;
      share_token: string | null;
    }>(`SELECT visibility, share_token FROM conversations WHERE id = $1`, [
      conversationId,
    ]);
    expect(visibility).toBe("private");
    expect(token).toBeNull();
  });
});
