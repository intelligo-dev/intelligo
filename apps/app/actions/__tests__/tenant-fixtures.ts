/**
 * Tenants for the isolation suites: the workspace, owner and invited
 * member `@intelligo-dev/auth/testing` makes, and one of every row a
 * server action reads or writes, each free-text field carrying the
 * tenant's canary.
 *
 * The users, the session cookies, the fingerprint and the leak check
 * are the framework's helpers, the ones an app's own suite uses. What
 * is here is this app's catalogue of rows.
 *
 * Nothing here is imported at module load: the suites stub the
 * environment and reset modules first, so every framework module is
 * loaded lazily from inside a function.
 */

import type { Client } from "pg";

import type { TestActor, TestWorkspace } from "@intelligo-dev/auth/testing";

/** One signed-in user: what a request from them carries. */
export type Actor = TestActor;

export type Tenant = TestWorkspace & {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  documentId: string;
  factId: string;
  memoryId: string;
  notificationId: string;
  invitationId: string;
  paymentId: string;
  invoiceId: string;
};

const testing = () => import("@intelligo-dev/auth/testing");

/** The raw connection fixtures and assertions read and write through. */
export async function pg(): Promise<Client> {
  const { testClient } = await import("@intelligo-dev/core/testing");
  return testClient();
}

export async function closeFixtures(): Promise<void> {
  const { closeTestClient } = await import("@intelligo-dev/core/testing");
  await closeTestClient();
}

export function headersOf(actor: Actor): Headers {
  return new Headers({ cookie: actor.cookie });
}

/** Runs `fn` as `actor`: the framework reads the request's headers from here. */
export async function asActor<T>(
  actor: Actor,
  fn: () => Promise<T>
): Promise<T> {
  return (await testing()).asActor(actor, fn);
}

/** The workspace `actor` resolves to, as every action resolves it. */
export async function activeWorkspaceOf(actor: Actor): Promise<string> {
  return (await testing()).activeWorkspaceOf(actor);
}

/**
 * A workspace with an owner and a member, and a row of each kind the
 * actions touch, owned by the owner.
 */
export async function seedTenant(prefix: string): Promise<Tenant> {
  const { createTestWorkspace } = await testing();
  const { auth } = await import("@intelligo-dev/auth");
  const conversations = await import("@intelligo-dev/core/conversations");
  const { saveDocument } = await import("@intelligo-dev/core/documents");
  const { createNotification } =
    await import("@intelligo-dev/core/notifications");
  const { openLocalInvoice } = await import("@intelligo-dev/billing");
  const { fromMajor } = await import("@intelligo-dev/core/money");

  const workspace = await createTestWorkspace(prefix);
  const { canary, owner, workspaceId } = workspace;

  const pending = await auth.api.createInvitation({
    headers: headersOf(owner),
    body: {
      email: `${prefix}-invitee@example.test`,
      role: "member",
      organizationId: workspaceId,
    },
  });

  const actor = { workspaceId, userId: owner.userId };
  const conversation = await conversations.createConversation(actor, {
    agentId: "assistant",
    modelId: "google/gemini-2.5-flash",
    title: `${canary} conversation`,
  });
  const userMessageId = crypto.randomUUID();
  const assistantMessageId = crypto.randomUUID();
  await conversations.saveMessages(actor, [
    {
      id: userMessageId,
      conversationId: conversation.id,
      role: "user",
      parts: JSON.stringify([{ type: "text", text: `${canary} question` }]),
    },
    {
      id: assistantMessageId,
      conversationId: conversation.id,
      role: "assistant",
      parts: JSON.stringify([{ type: "text", text: `${canary} answer` }]),
    },
  ]);
  await conversations.voteMessage(actor, {
    chatId: conversation.id,
    messageId: assistantMessageId,
    type: "up",
  });

  const documentId = crypto.randomUUID();
  for (const version of ["first", "second"]) {
    await saveDocument(actor, {
      id: documentId,
      title: `${canary} document`,
      content: `${canary} ${version} version`,
      kind: "text",
    });
  }

  const factId = crypto.randomUUID();
  await (
    await pg()
  ).query(
    `INSERT INTO user_facts
       (id, user_id, workspace_id, category, key, value, confidence, importance, created_at)
     VALUES ($1, $2, $3, 'skill', 'testing', $4, 0.9, 7, now())`,
    [factId, owner.userId, workspaceId, JSON.stringify(`${canary} fact`)]
  );

  const memoryId = crypto.randomUUID();
  await (
    await pg()
  ).query(
    `INSERT INTO user_memories
       (id, user_id, workspace_id, kind, content, importance, created_at)
     VALUES ($1, $2, $3, 'insight', $4, 5, now())`,
    [memoryId, owner.userId, workspaceId, `${canary} memory`]
  );

  const notification = await createNotification({
    userId: owner.userId,
    workspaceId,
    type: "system",
    title: `${canary} notification`,
    message: `${canary} notification body`,
  });
  if (!notification) throw new Error("notification not created");

  const invoice = await openLocalInvoice({
    workspaceId,
    userId: owner.userId,
    reference: `${prefix}-bundle`,
    price: fromMajor(5, "USD"),
    description: `${canary} invoice`,
  });
  const { rows } = await (
    await pg()
  ).query<{ id: string }>(`SELECT id FROM payments WHERE invoice_id = $1`, [
    invoice.invoiceId,
  ]);

  return {
    ...workspace,
    conversationId: conversation.id,
    userMessageId,
    assistantMessageId,
    documentId,
    factId,
    memoryId,
    notificationId: notification.id,
    invitationId: pending.id,
    paymentId: rows[0]!.id,
    invoiceId: invoice.invoiceId,
  };
}

/** The ids of the rows this catalogue adds to the framework's workspace. */
function rowIds(t: Tenant): string[] {
  return [
    t.conversationId,
    t.userMessageId,
    t.assistantMessageId,
    t.documentId,
    t.factId,
    t.memoryId,
    t.notificationId,
    t.invitationId,
    t.paymentId,
    t.invoiceId,
  ];
}

/** Every identifier of the tenant's that an answer to someone else must not carry. */
export function tenantIds(t: Tenant): string[] {
  return [
    t.owner.userId,
    t.member.userId,
    t.owner.email,
    t.member.email,
    t.workspaceId,
    t.memberWorkspaceId,
    t.ownerMemberId,
    t.memberRecordId,
    ...rowIds(t),
  ];
}

/**
 * Whether `outcome` carries the victim's data: its canary, or one of
 * its ids that the call was not handed. An id the caller passed in
 * may come back (a write under a reused id answers with it).
 */
export function leaks(
  outcome: unknown,
  victim: Tenant,
  args: unknown[]
): string[] {
  const passed = JSON.stringify(args);
  const text = JSON.stringify(outcome) ?? "";
  return [victim.canary, ...tenantIds(victim)].filter(
    (needle) => !passed.includes(needle) && text.includes(needle)
  );
}

/**
 * A hash per table of every row reachable from the tenant: its
 * workspaces, its users and its conversations. Two equal fingerprints
 * mean nobody changed, added or removed one of the tenant's rows.
 */
export async function fingerprint(t: Tenant): Promise<Record<string, string>> {
  return (await testing()).fingerprintRows(t, {
    conversationIds: [t.conversationId],
  });
}

/**
 * The fingerprint once work the tenant's creation started in the
 * background (a welcome notification) has landed.
 */
export async function settledFingerprint(
  t: Tenant
): Promise<Record<string, string>> {
  return (await testing()).settledFingerprint(t, {
    conversationIds: [t.conversationId],
  });
}

/** Deletes the tenants' workspaces and users, and everything that cascades from them. */
export async function dropTenants(tenants: Tenant[]): Promise<void> {
  await (await testing()).dropTestWorkspaces(tenants);
}
