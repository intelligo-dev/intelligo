import { expect, test } from "@playwright/test";

import { awaitRow, signUp, uniqueEmail } from "./support";

/**
 * The feature that is not a conversation: the page queues the work and
 * does not wait for it, the job runs with nobody on the page, and what
 * it wrote and charged is there when the person comes back.
 */
test("a summary is written in the background, and is there, charged by the page, on return", async ({
  page,
}) => {
  const email = uniqueEmail("summary");
  await signUp(page, { name: "Summary Owner", email });

  await page.goto("/summaries");
  await expect(page.getByText("No summaries yet")).toBeVisible();

  await page.getByLabel("Title", { exact: true }).fill("Field notes");
  await page
    .getByLabel("Text", { exact: true })
    .fill("The harvest came in early. Yields were up a tenth on last year.");
  await expect(page.getByText("1 page · $0.02")).toBeVisible();
  await page.getByRole("button", { name: "Summarise" }).click();

  // Queued and listed at once; the form is free for the next one.
  await expect(page.getByText("Field notes")).toBeVisible();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("");

  // The person leaves. The job finishes without the page.
  await page.goto("/dashboard");
  const job = await awaitRow<{ id: string; result: { documentId: string } }>(
    `SELECT j.id, j.result FROM jobs j JOIN users u ON u.id = j.user_id
      WHERE u.email = $1 AND j.kind = 'summary.write' AND j.status = 'succeeded'`,
    [email]
  );
  expect(job.result.documentId).toBe(`summary-${job.id}`);

  // The run was held and charged at the page price, not at its tokens'.
  const run = await awaitRow<{ charged: string; price: string }>(
    `SELECT e.charged_micros AS charged, e.price_micros AS price
       FROM executions e JOIN users u ON u.id = e.user_id
      WHERE u.email = $1 AND e.capability = 'summary.write' AND e.status = 'succeeded'`,
    [email]
  );
  expect(Number(run.price)).toBe(20_000);
  expect(Number(run.charged)).toBe(20_000);

  // They come back: it is written, with what it cost, and it opens.
  await page.goto("/summaries");
  const row = page.getByRole("listitem").filter({ hasText: "Field notes" });
  await expect(row.getByText("Written")).toBeVisible();
  await expect(row.getByText("1 page · $0.02")).toBeVisible();

  await row.getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/artifacts\?document=summary-/);
  await expect(
    page.getByRole("dialog").getByText("Summary: Field notes")
  ).toBeVisible();
});

test("a text over the limit is refused before anything is queued", async ({
  page,
}) => {
  const email = uniqueEmail("summary-long");
  await signUp(page, { name: "Long Text Owner", email });

  await page.goto("/summaries");
  await page.getByLabel("Title", { exact: true }).fill("Too long");
  await page.getByLabel("Text", { exact: true }).fill("x".repeat(150_001));

  await expect(
    page.getByText("The text is longer than 150,000 characters.")
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Summarise" })).toBeDisabled();
});
