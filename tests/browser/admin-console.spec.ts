import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { awaitRow, send, signUp, uniqueEmail, withDatabase } from "./support";

/**
 * A platform admin answers a support ticket: opens the workspace, sees
 * its runs, opens one, and finds one by the id a ticket quotes. Serial:
 * each step uses the session and the run the first one made.
 */
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("admin");

test.describe("the admin console's runs", () => {
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;
  let run: { id: string; request_id: string; workspace_id: string };

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    await signUp(page, { name: "Console Admin", email });
    await page.goto("/chat");
    await send(page, "hello from the console spec");
    await expect(
      page.getByText('You said: "hello from the console spec"')
    ).toBeVisible({ timeout: 30_000 });

    // The run this account's turn was billed as, once it has settled.
    const user = await awaitRow<{ id: string }>(
      `SELECT id FROM users WHERE email = $1`,
      [email]
    );
    run = await awaitRow(
      `SELECT id, request_id, workspace_id FROM executions
        WHERE user_id = $1 AND status = 'succeeded'`,
      [user.id]
    );
    workspaceId = run.workspace_id;
    // An admin is a row: what `intelligo admin grant` writes.
    await withDatabase((client) =>
      client.query(`UPDATE users SET role = 'platform-admin' WHERE id = $1`, [
        user.id,
      ])
    );
  });
  test.afterAll(() => context.close());

  const runRows = () =>
    page.getByRole("row").filter({ hasText: "chat.message" });

  test("lists the workspace's runs with how each ended", async () => {
    await page.goto(`/admin/users/${workspaceId}`);

    await expect(page.getByText("Executions", { exact: true })).toBeVisible();
    await expect(runRows().first()).toBeVisible();
    await expect(runRows().first()).toContainText("Succeeded");
  });

  test("opens a run beside the list, with its ids and who paid", async () => {
    await page.goto(`/admin/users/${workspaceId}`);
    await runRows().first().click();

    await expect(page).toHaveURL(new RegExp(`open=${run.id}`));
    await expect(page.getByText("Request ID", { exact: true })).toBeVisible();
    await expect(page.getByText(run.request_id, { exact: true })).toBeVisible();
    await expect(page.getByText("Paid by", { exact: true })).toBeVisible();
    await expect(
      page.getByText("The workspace", { exact: true })
    ).toBeVisible();
  });

  test("finds a run by its request id, and nothing for an id no run has", async () => {
    await page.goto(
      `/admin/users/${workspaceId}?q=${encodeURIComponent(run.request_id)}`
    );
    await expect(runRows()).toHaveCount(1);

    await page.goto(`/admin/users/${workspaceId}?q=no-such-run`);
    await expect(page.getByText("No executions.")).toBeVisible();
  });

  test("opens a run from a link that carries its request id", async () => {
    await page.goto(
      `/admin/users/${workspaceId}?open=${encodeURIComponent(run.request_id)}`
    );
    await expect(page.getByText("Execution ID", { exact: true })).toBeVisible();
    await expect(page.getByText(run.id, { exact: true })).toBeVisible();
  });
});
