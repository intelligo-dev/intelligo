import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { awaitRow, signUp, uniqueEmail, withDatabase } from "./support";

/**
 * An owner invites a colleague, who follows the invitation's link in a
 * browser of their own and joins. Serial: the second person accepts
 * what the first one sent.
 */
test.describe.configure({ mode: "serial" });

const ownerEmail = uniqueEmail("owner");
const inviteeEmail = uniqueEmail("invitee");

test.describe("inviting a colleague", () => {
  let ownerContext: BrowserContext;
  let inviteeContext: BrowserContext;
  let owner: Page;
  let invitee: Page;
  let invitationId: string;

  test.beforeAll(async ({ browser }) => {
    ownerContext = await browser.newContext();
    owner = await ownerContext.newPage();
    await signUp(owner, { name: "Team Owner", email: ownerEmail });
    inviteeContext = await browser.newContext();
    invitee = await inviteeContext.newPage();
    await signUp(invitee, { name: "Team Invitee", email: inviteeEmail });
  });
  test.afterAll(async () => {
    await ownerContext.close();
    await inviteeContext.close();
  });

  test("sends an invitation, which then waits in the list", async () => {
    await owner.goto("/settings/team");
    await owner.getByLabel("Email").fill(inviteeEmail);
    await owner.getByRole("button", { name: "Send invitation" }).click();

    await expect(
      owner.getByText(`Invitation sent to ${inviteeEmail}`)
    ).toBeVisible();
    await expect(owner.getByText(inviteeEmail).first()).toBeVisible();

    invitationId = (
      await awaitRow<{ id: string }>(
        `SELECT id FROM invitation WHERE email = $1 AND status = 'pending'`,
        [inviteeEmail]
      )
    ).id;
  });

  test("tells someone who has not verified their address to do that first", async () => {
    await invitee.goto(`/accept-invitation/${invitationId}`);

    await expect(
      invitee.getByText("Verify your email first", { exact: true })
    ).toBeVisible();
    await expect(invitee.getByRole("button", { name: "Accept" })).toHaveCount(
      0
    );
    // Not an error page, and nothing of the invitation.
    await expect(invitee.getByText(/Something went wrong/)).toHaveCount(0);
    await expect(invitee.getByText("Team Owner")).toHaveCount(0);
  });

  test("shows the invitation to the person it was sent to, who accepts it", async () => {
    // What following the verification link does; there is no inbox here.
    await withDatabase((client) =>
      client.query(`UPDATE users SET email_verified = true WHERE email = $1`, [
        inviteeEmail,
      ])
    );
    await invitee.goto(`/accept-invitation/${invitationId}`);
    await expect(
      invitee.getByText("Workspace invitation", { exact: true })
    ).toBeVisible();
    await expect(invitee.getByText("Team Owner").first()).toBeVisible();

    await invitee.getByRole("button", { name: "Accept" }).click();

    // They land inside the app, a member of the owner's workspace.
    await expect(invitee).not.toHaveURL(/accept-invitation/, {
      timeout: 15_000,
    });
    const membership = await awaitRow<{ role: string }>(
      `SELECT m.role FROM member m
         JOIN users u ON u.id = m.user_id
         JOIN invitation i ON i.organization_id = m.organization_id
        WHERE u.email = $1 AND i.id = $2`,
      [inviteeEmail, invitationId]
    );
    expect(membership.role).toBe("member");
  });

  test("lists the new member for the owner, and the invitation no longer waits", async () => {
    await owner.goto("/settings/team");
    await expect(
      owner.getByRole("row").filter({ hasText: inviteeEmail })
    ).toHaveCount(1);
    const { status } = await awaitRow<{ status: string }>(
      `SELECT status FROM invitation WHERE id = $1`,
      [invitationId]
    );
    expect(status).toBe("accepted");
  });

  test("does not show the invitation to someone it was not sent to", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const stranger = await context.newPage();
    await signUp(stranger, {
      name: "Team Stranger",
      email: uniqueEmail("stranger"),
    });

    await stranger.goto(`/accept-invitation/${invitationId}`);

    await expect(stranger.getByRole("button", { name: "Accept" })).toHaveCount(
      0
    );
    await expect(stranger.getByText("Team Owner")).toHaveCount(0);
    await context.close();
  });
});
