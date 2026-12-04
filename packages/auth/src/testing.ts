/**
 * For an app's own integration tests: real users and a real workspace,
 * made the way a person makes them, and the two checks a tenant
 * isolation test is built from.
 *
 *     const mine = await createTestWorkspace("mine");
 *     const theirs = await createTestWorkspace("theirs");
 *     const before = await fingerprintRows(theirs);
 *     const outcome = await asActor(mine.owner, () => myAction(theirs.workspaceId));
 *     expect(leaks(outcome, theirs, [theirs.workspaceId])).toEqual([]);
 *     expect(await fingerprintRows(theirs)).toEqual(before);
 *
 * Users are signed up through Better-Auth, so each has a session cookie
 * a guard accepts, and a member joins through an invitation, so the
 * membership is one the framework wrote. Rows are read through
 * `@intelligo-dev/core/testing`'s connection, which refuses a
 * production process.
 *
 * Nothing is imported when this module loads: a suite stubs its
 * environment first, and the framework's modules read it as they load.
 * Import from `@intelligo-dev/auth/testing`, in tests only.
 */

export { totpCode } from "./totp-code";

/** One signed-in user: what a request from them carries. */
export type TestActor = {
  userId: string;
  email: string;
  /** The session cookie, as a `cookie` header's value. */
  cookie: string;
};

/** A workspace with its owner and one member who joined by invitation. */
export type TestWorkspace = {
  prefix: string;
  /**
   * A string unique to this workspace. Its users' names carry it; put
   * it in every free-text field of the rows you add, and `leaks` finds
   * it in whatever another tenant is answered with.
   */
  canary: string;
  owner: TestActor;
  member: TestActor;
  /** The owner's personal workspace, which the member joined. */
  workspaceId: string;
  /** The member's own personal workspace. */
  memberWorkspaceId: string;
  /** The `member` rows of the owner and the member in `workspaceId`. */
  ownerMemberId: string;
  memberRecordId: string;
};

/** Passes the sign-up rule: eight or more characters, an upper, a lower and a digit. */
export const TEST_PASSWORD = "Password123!";

async function query<Row extends Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<Row[]> {
  const { testClient } = await import("@intelligo-dev/core/testing");
  const { rows } = await (await testClient()).query(text, params);
  return rows as Row[];
}

/** The request headers of `actor`. */
export function headersOf(actor: TestActor): Headers {
  return new Headers({ cookie: actor.cookie });
}

/** Runs `fn` as `actor`: every guard under it reads the actor's session. */
export async function asActor<T>(
  actor: TestActor,
  fn: () => Promise<T>
): Promise<T> {
  const { withRequestHeaders } =
    await import("@intelligo-dev/core/request-context");
  return withRequestHeaders(headersOf(actor), fn);
}

/**
 * Signs a user up through Better-Auth and marks the address verified,
 * as a test has no inbox to click a link in. The user gets a personal
 * workspace, as every sign-up does.
 */
export async function signUpVerified(
  email: string,
  name: string
): Promise<TestActor> {
  const { auth } = await import("./server");
  const response = await auth.api.signUpEmail({
    body: { email, password: TEST_PASSWORD, name },
    asResponse: true,
  });
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error(`sign-up set no session cookie for ${email}`);
  const cookie = setCookie.split(",")[0]!.split(";")[0]!;
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  if (!session?.user) throw new Error(`no session after sign-up for ${email}`);
  await query(`UPDATE users SET email_verified = true WHERE id = $1`, [
    session.user.id,
  ]);
  return { userId: session.user.id, email, cookie };
}

/** The workspace `actor` resolves to, as every guard resolves it. */
export async function activeWorkspaceOf(actor: TestActor): Promise<string> {
  const { requireWorkspace } = await import("./helpers");
  return asActor(actor, async () => (await requireWorkspace()).workspace.id);
}

/** Makes `workspaceId` the actor's active workspace, and checks that it is. */
export async function setActiveWorkspace(
  actor: TestActor,
  workspaceId: string
): Promise<void> {
  const { auth } = await import("./server");
  await auth.api.setActiveOrganization({
    headers: headersOf(actor),
    body: { organizationId: workspaceId },
  });
  const active = await activeWorkspaceOf(actor);
  if (active !== workspaceId) {
    throw new Error(
      `${actor.email} is active in ${active}, not ${workspaceId}`
    );
  }
}

async function personalWorkspace(userId: string): Promise<string> {
  const rows = await query<{ organization_id: string }>(
    `SELECT organization_id FROM member WHERE user_id = $1 AND role = 'owner'
      ORDER BY created_at LIMIT 1`,
    [userId]
  );
  if (!rows[0]) throw new Error(`no personal workspace for ${userId}`);
  return rows[0].organization_id;
}

async function memberRecord(
  workspaceId: string,
  userId: string
): Promise<string> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM member WHERE organization_id = $1 AND user_id = $2`,
    [workspaceId, userId]
  );
  if (!rows[0]) throw new Error(`${userId} is not a member of ${workspaceId}`);
  return rows[0].id;
}

/**
 * Two users and the first one's workspace, which the second joined by
 * accepting an invitation; both are active in it. `prefix` goes into
 * their addresses (`<prefix>-owner@example.test`), so it is unique per
 * run: a timestamp, a random suffix.
 */
export async function createTestWorkspace(
  prefix: string
): Promise<TestWorkspace> {
  const { auth } = await import("./server");
  const canary = `CANARY-${prefix}`;
  const owner = await signUpVerified(
    `${prefix}-owner@example.test`,
    `${canary} owner`
  );
  const member = await signUpVerified(
    `${prefix}-member@example.test`,
    `${canary} member`
  );
  const workspaceId = await personalWorkspace(owner.userId);
  const memberWorkspaceId = await personalWorkspace(member.userId);
  await setActiveWorkspace(owner, workspaceId);

  const invitation = await auth.api.createInvitation({
    headers: headersOf(owner),
    body: { email: member.email, role: "member", organizationId: workspaceId },
  });
  await auth.api.acceptInvitation({
    headers: headersOf(member),
    body: { invitationId: invitation.id },
  });
  await setActiveWorkspace(member, workspaceId);

  return {
    prefix,
    canary,
    owner,
    member,
    workspaceId,
    memberWorkspaceId,
    ownerMemberId: await memberRecord(workspaceId, owner.userId),
    memberRecordId: await memberRecord(workspaceId, member.userId),
  };
}

/** The ids `createTestWorkspace` made, which another tenant must never be answered with. */
export function testWorkspaceIds(workspace: TestWorkspace): string[] {
  return [
    workspace.owner.userId,
    workspace.member.userId,
    workspace.owner.email,
    workspace.member.email,
    workspace.workspaceId,
    workspace.memberWorkspaceId,
    workspace.ownerMemberId,
    workspace.memberRecordId,
  ];
}

/**
 * What of the victim's is in `outcome`: its canary, or one of its ids
 * that the call was not handed. An id the caller passed in may come
 * back (a write under a reused id answers with it), so `args` are left
 * out. `ids` adds the ids of rows the suite itself created for the
 * victim. An empty list is a pass.
 */
export function leaks(
  outcome: unknown,
  victim: Pick<TestWorkspace, "canary"> & Partial<TestWorkspace>,
  args: unknown[] = [],
  ids: readonly string[] = []
): string[] {
  const passed = JSON.stringify(args) ?? "";
  const text = JSON.stringify(outcome) ?? "";
  const own =
    victim.owner && victim.member
      ? testWorkspaceIds(victim as TestWorkspace)
      : [];
  return [victim.canary, ...own, ...ids].filter(
    (needle) => !passed.includes(needle) && text.includes(needle)
  );
}

/** Columns that name whose row it is, wherever a table has one. */
const SCOPE_COLUMNS = [
  "workspace_id",
  "organization_id",
  "user_id",
  "inviter_id",
  "conversation_id",
  "chat_id",
] as const;

/**
 * Columns whose values move without anyone acting on the tenant, by
 * table, with the reason. They are left out of the fingerprint.
 */
export const VOLATILE_COLUMNS: Record<
  string,
  { columns: string[]; why: string }
> = {
  sessions: {
    columns: ["expires_at", "updated_at"],
    why: "a session's expiry slides whenever its owner's request reads it",
  },
};

/**
 * Tables left out of the fingerprint, with the reason. Everything else
 * that names a workspace, user, organization, conversation or chat is
 * in it, so a new table is covered without being listed.
 */
export const EXCLUDED_TABLES: Record<string, string> = {
  verifications:
    "keyed by an identifier string, not by a user: no column ties it to a tenant",
  rate_limits: "keyed by an IP and path, not by a tenant",
};

export type FingerprintOptions = {
  /** Conversations of the tenant beyond the ones its workspaces and users own. */
  conversationIds?: readonly string[];
  /** More tables to leave out, each with the reason. */
  excludedTables?: Record<string, string>;
  /** More columns that move on their own, by table. */
  volatileColumns?: Record<string, { columns: string[]; why: string }>;
};

/**
 * A hash per table of every row reachable from the tenant: its
 * workspaces, its users and its conversations, in every table of the
 * database that names one, your own tables included. Two equal
 * fingerprints mean nobody changed, added or removed one of the
 * tenant's rows.
 */
export async function fingerprintRows(
  tenant: Pick<
    TestWorkspace,
    "workspaceId" | "memberWorkspaceId" | "owner" | "member"
  >,
  options: FingerprintOptions = {}
): Promise<Record<string, string>> {
  const columns = await query<{ table_name: string; column_name: string }>(
    `SELECT c.table_name, c.column_name
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name, c.ordinal_position`
  );
  const tables = new Map<string, string[]>();
  for (const { table_name, column_name } of columns) {
    tables.set(table_name, [...(tables.get(table_name) ?? []), column_name]);
  }

  const workspaces = [tenant.workspaceId, tenant.memberWorkspaceId];
  const users = [tenant.owner.userId, tenant.member.userId];
  const owned = tables.has("conversations")
    ? await query<{ id: string }>(
        `SELECT id FROM conversations WHERE workspace_id = ANY($1) OR user_id = ANY($2)`,
        [workspaces, users]
      )
    : [];
  const chats = [
    ...(options.conversationIds ?? []),
    ...owned.map((row) => row.id),
  ];
  const values: Record<(typeof SCOPE_COLUMNS)[number], string[]> = {
    workspace_id: workspaces,
    organization_id: workspaces,
    user_id: users,
    inviter_id: users,
    conversation_id: chats,
    chat_id: chats,
  };
  const excluded = { ...EXCLUDED_TABLES, ...options.excludedTables };
  const moving = { ...VOLATILE_COLUMNS, ...options.volatileColumns };

  const result: Record<string, string> = {};
  for (const [table, names] of tables) {
    if (table in excluded) continue;
    const filters: string[] = [];
    const params: string[][] = [];
    for (const column of SCOPE_COLUMNS) {
      if (!names.includes(column)) continue;
      params.push(values[column]);
      filters.push(`"${column}"::text = ANY($${params.length})`);
    }
    if (table === "organization") {
      params.push(workspaces);
      filters.push(`id = ANY($${params.length})`);
    }
    if (table === "users") {
      params.push(users);
      filters.push(`id = ANY($${params.length})`);
    }
    if (filters.length === 0) continue;
    const volatile = new Set(moving[table]?.columns ?? []);
    const kept = names
      .filter((name) => !volatile.has(name))
      .map((name) => `"${name}"`)
      .join(", ");
    const rows = await query<{ hash: string | null; n: string }>(
      `SELECT md5(string_agg(r::text, '|' ORDER BY r::text)) AS hash, count(*) AS n
         FROM (SELECT ${kept} FROM "${table}" WHERE ${filters.join(" OR ")}) r`,
      params
    );
    result[table] = `${rows[0]!.n}:${rows[0]!.hash ?? "-"}`;
  }
  return result;
}

/**
 * The fingerprint once work the tenant's creation started in the
 * background (a welcome notification) has landed: read until two
 * readings a tenth of a second apart agree.
 */
export async function settledFingerprint(
  tenant: Parameters<typeof fingerprintRows>[0],
  options: FingerprintOptions = {}
): Promise<Record<string, string>> {
  let previous = await fingerprintRows(tenant, options);
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const next = await fingerprintRows(tenant, options);
    if (JSON.stringify(next) === JSON.stringify(previous)) return next;
    previous = next;
  }
  throw new Error("the tenant's fingerprint did not settle");
}

/** Deletes the workspaces and users, and everything that cascades from them. */
export async function dropTestWorkspaces(
  workspaces: readonly Pick<
    TestWorkspace,
    "workspaceId" | "memberWorkspaceId" | "owner" | "member"
  >[]
): Promise<void> {
  for (const workspace of workspaces) {
    await query(`DELETE FROM organization WHERE id = ANY($1)`, [
      [workspace.workspaceId, workspace.memberWorkspaceId],
    ]);
    await query(`DELETE FROM users WHERE id = ANY($1)`, [
      [workspace.owner.userId, workspace.member.userId],
    ]);
  }
}
