import { expect, test } from "@playwright/test";

import { awaitRow, signUp, uniqueEmail, withDatabase } from "./support";

/**
 * A notification is written from the messages by its type, from what it
 * recorded, and one of a type the messages do not name shows the text
 * stored with it.
 */
test("notifications read from the messages, and a product's own as stored", async ({
  page,
}) => {
  const email = uniqueEmail("notify");
  await signUp(page, { name: "Notified Owner", email });
  const { id: userId } = await awaitRow<{ id: string }>(
    `SELECT id FROM users WHERE email = $1`,
    [email]
  );

  await withDatabase(async (client) => {
    const add = (
      type: string,
      title: string,
      message: string,
      metadata: Record<string, unknown>
    ) =>
      client.query(
        `INSERT INTO notifications (id, user_id, type, title, message, is_read, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, false, $6, now())`,
        [
          `e2e-${type}-${Date.now()}`,
          userId,
          type,
          title,
          message,
          JSON.stringify(metadata),
        ]
      );
    // Stored with other words than the messages have, to tell which shows.
    await add("quota_warning_80", "stored title", "stored message", {
      workspaceName: "Acme",
      percentageUsed: 80,
      usedMicros: 8_000_000,
      allowanceMicros: 10_000_000,
      currency: "USD",
    });
    await add(
      "digest_ready",
      "Your digest is ready",
      "Three things happened.",
      {
        count: 3,
      }
    );
  });

  await page.goto("/notifications");

  await expect(page.getByText("Allowance Warning").first()).toBeVisible();
  await expect(
    page
      .getByText(
        'Your workspace "Acme" has used $8.00 of its $10.00 monthly allowance (80%).'
      )
      .first()
  ).toBeVisible();
  await expect(page.getByText("stored message")).toHaveCount(0);

  await expect(page.getByText("Your digest is ready").first()).toBeVisible();
  await expect(page.getByText("Three things happened.").first()).toBeVisible();
});
