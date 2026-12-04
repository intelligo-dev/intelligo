import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.mock is hoisted above the static imports, so any shared spy its
// factories reference must be created inside vi.hoisted. Inlining vi.fn()
// in each factory would give every test a fresh spy and break the
// `toHaveBeenCalled()` assertions below.
const {
  headersMock,
  getSessionMock,
  getFullOrganizationMock,
  listOrganizationsMock,
  findMembershipMock,
  updateSetMock,
} = vi.hoisted(() => ({
  headersMock: vi.fn(async () => new Headers()),
  getSessionMock: vi.fn(),
  getFullOrganizationMock: vi.fn(),
  listOrganizationsMock: vi.fn(),
  findMembershipMock: vi.fn(),
  updateSetMock: vi.fn(),
}));

vi.mock("@intelligo-dev/core/request-context", () => ({
  getRequestHeaders: headersMock,
}));

vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    update: () => ({
      set: (values: unknown) => ({
        where: async (...args: unknown[]) => updateSetMock(values, ...args),
      }),
    }),
  },
}));

vi.mock("@intelligo-dev/core/db/schema", () => ({
  users: { id: "id", role: "role" },
}));

// The membership read has its own suite, against a real database
// (membership.int.test.ts); here it is what the guards are handed.
vi.mock("./membership", () => ({ findMembership: findMembershipMock }));

vi.mock("./server", () => ({
  auth: {
    api: {
      getSession: getSessionMock,
      getFullOrganization: getFullOrganizationMock,
      listOrganizations: listOrganizationsMock,
    },
  },
}));

import {
  getAuthSession,
  requireAuth,
  getWorkspaceContext,
  getWorkspaceContextById,
  requireWorkspace,
  requireRole,
  requirePlatformAdmin,
} from "./helpers";
import { isAuthGuardError } from "./guard-error";

const userFixture = {
  id: "user_1",
  email: "u@example.com",
  emailVerified: true,
} as unknown as {
  id: string;
  email: string;
};
const sessionFixture = {
  id: "sess_1",
  userId: "user_1",
  activeOrganizationId: "org_1",
};

const membershipFixture = {
  workspace: { id: "org_1", name: "Acme", slug: "acme", logo: null },
  membership: { id: "mem_1", role: "owner" },
};

function signedIn(session: Record<string, unknown> = sessionFixture) {
  getSessionMock.mockResolvedValue({ session, user: userFixture });
}

beforeEach(() => {
  getSessionMock.mockReset();
  getFullOrganizationMock.mockReset();
  listOrganizationsMock.mockReset();
  findMembershipMock.mockReset();
  headersMock.mockClear();
});

describe("getAuthSession", () => {
  it("returns session + user when Better-Auth yields a session", async () => {
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    const result = await getAuthSession();

    expect(result).toEqual({ session: sessionFixture, user: userFixture });
  });

  it("returns null when Better-Auth returns undefined", async () => {
    getSessionMock.mockResolvedValue(undefined);

    const result = await getAuthSession();

    expect(result).toBeNull();
  });

  it("returns null when session exists but user is missing", async () => {
    getSessionMock.mockResolvedValue({ session: sessionFixture, user: null });

    const result = await getAuthSession();

    expect(result).toBeNull();
  });

  it("returns null for an account scheduled for deletion, so every guard refuses it", async () => {
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: { ...userFixture, deletedAt: new Date() },
    });

    expect(await getAuthSession()).toBeNull();
    await expect(requireAuth()).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});

describe("requireAuth", () => {
  it("passes through the session when authenticated", async () => {
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    const result = await requireAuth();

    expect(result.user).toEqual(userFixture);
  });

  it("throws Unauthorized when no session", async () => {
    getSessionMock.mockResolvedValue(null);

    await expect(requireAuth()).rejects.toThrow("Unauthorized");
  });

  it("types the failure as unauthenticated", async () => {
    getSessionMock.mockResolvedValue(null);

    const error = await requireAuth().catch((e: unknown) => e);

    expect(isAuthGuardError(error)).toBe(true);
    expect(error).toMatchObject({ code: "unauthenticated" });
  });
});

describe("getWorkspaceContext", () => {
  it("returns the session, the workspace and the membership", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await getWorkspaceContext();

    expect(result).toEqual({
      session: sessionFixture,
      user: userFixture,
      ...membershipFixture,
    });
  });

  it("asks for the session's active organization, for this user, in one read", async () => {
    signedIn({ ...sessionFixture, activeOrganizationId: "org_active" });
    findMembershipMock.mockResolvedValue(membershipFixture);

    await getWorkspaceContext();

    expect(findMembershipMock).toHaveBeenCalledTimes(1);
    expect(findMembershipMock).toHaveBeenCalledWith("user_1", {
      prefer: "org_active",
    });
  });

  it("never reads the whole organization: its members and invitations are not a guard's business", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(membershipFixture);

    await getWorkspaceContext();
    await requireWorkspace();
    await requireRole(["owner"]);
    await getWorkspaceContextById("org_1");

    expect(getFullOrganizationMock).not.toHaveBeenCalled();
    expect(listOrganizationsMock).not.toHaveBeenCalled();
  });

  it("states no preference when the session names no active organization", async () => {
    signedIn({ ...sessionFixture, activeOrganizationId: null });
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await getWorkspaceContext();

    expect(findMembershipMock).toHaveBeenCalledWith("user_1", {
      prefer: null,
    });
    expect(result!.workspace.id).toBe("org_1");
  });

  it("acts in whichever workspace the read returns when the active one no longer admits the user", async () => {
    signedIn({ ...sessionFixture, activeOrganizationId: "org_removed" });
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await getWorkspaceContext();

    expect(result!.workspace.id).toBe("org_1");
  });

  it("returns null when user has no workspaces at all", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(null);

    expect(await getWorkspaceContext()).toBeNull();
  });

  it("returns null when session is missing", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await getWorkspaceContext();

    expect(result).toBeNull();
    expect(findMembershipMock).not.toHaveBeenCalled();
  });
});

describe("getWorkspaceContextById", () => {
  it("asks for that workspace only, and returns it when the user is a member", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await getWorkspaceContextById("org_1");

    expect(findMembershipMock).toHaveBeenCalledWith("user_1", {
      only: "org_1",
    });
    expect(result!.workspace.id).toBe("org_1");
    expect(result!.membership.role).toBe("owner");
  });

  it("returns null when the workspace is missing or does not admit the user", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(null);

    expect(await getWorkspaceContextById("org_missing")).toBeNull();
  });

  it("returns null without a session, before any read", async () => {
    getSessionMock.mockResolvedValue(null);

    expect(await getWorkspaceContextById("org_1")).toBeNull();
    expect(findMembershipMock).not.toHaveBeenCalled();
  });
});

describe("requireWorkspace", () => {
  it("returns context when workspace is active", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await requireWorkspace();

    expect(result.workspace.id).toBe("org_1");
  });

  it("throws when no workspace is active", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(null);

    await expect(requireWorkspace()).rejects.toThrow("No active workspace");
  });

  it("types a signed-in user with no workspace as no_workspace", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(null);

    const error = await requireWorkspace().catch((e: unknown) => e);

    expect(isAuthGuardError(error)).toBe(true);
    expect(error).toMatchObject({ code: "no_workspace" });
  });

  it("throws unauthenticated, not no_workspace, when there is no session", async () => {
    getSessionMock.mockResolvedValue(null);

    const error = await requireWorkspace().catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: "unauthenticated",
      message: "Unauthorized",
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
  });
});

describe("requireRole", () => {
  it("returns context when user's role is in the allowed set", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(membershipFixture);

    const result = await requireRole(["owner", "admin"]);

    expect(result.membership.role).toBe("owner");
  });

  it("admits a member who holds several roles when any of them is allowed", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue({
      ...membershipFixture,
      membership: { id: "mem_1", role: "member, admin" },
    });

    await expect(requireRole(["admin"])).resolves.toBeTruthy();
  });

  it("throws Insufficient permissions when role is not allowed", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue({
      ...membershipFixture,
      membership: { id: "mem_1", role: "member" },
    });

    await expect(requireRole(["owner", "admin"])).rejects.toThrow(
      "Insufficient permissions"
    );
  });

  it("bubbles up requireWorkspace failure when no workspace is active", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue(null);

    await expect(requireRole(["owner"])).rejects.toThrow("No active workspace");
  });

  it("tells a missing role (forbidden) from a missing session (unauthenticated)", async () => {
    signedIn();
    findMembershipMock.mockResolvedValue({
      ...membershipFixture,
      membership: { id: "mem_1", role: "member" },
    });
    await expect(requireRole(["owner"])).rejects.toMatchObject({
      code: "forbidden",
    });

    getSessionMock.mockResolvedValue(null);
    await expect(requireRole(["owner"])).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});

describe("requirePlatformAdmin", () => {
  // Platform admin is deliberately NOT the workspace `owner` role: any
  // user who creates a workspace owns it.
  beforeEach(() => {
    vi.unstubAllEnvs();
    updateSetMock.mockReset();
  });

  it("passes when the user's email is on the allowlist", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "admin@example.com, u@example.com");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    // Promoted by this call, which says so for the caller to audit.
    await expect(requirePlatformAdmin()).resolves.toEqual({
      session: sessionFixture,
      user: userFixture,
      promoted: true,
    });
  });

  it("matches case-insensitively", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "U@Example.COM");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).resolves.toBeTruthy();
  });

  it("promotes an allowlisted user into users.role on first use", async () => {
    // The env var is the bootstrap; the row is what every other check
    // reads — including Better-Auth's admin plugin, which cannot see
    // the environment at all.
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await requirePlatformAdmin();

    expect(updateSetMock).toHaveBeenCalledWith(
      { role: "platform-admin" },
      expect.anything()
    );
  });

  it("does not honour the allowlist for an address that is not verified", async () => {
    // Whoever registers the allowlisted address first would otherwise
    // be an admin.
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: { ...userFixture, emailVerified: false },
    });

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it("admits a user who has the role but is not on the allowlist", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "someone-else@example.com");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: { ...userFixture, role: "platform-admin" },
    });

    await expect(requirePlatformAdmin()).resolves.toBeTruthy();
    // Already promoted — nothing to write.
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it("still admits when the promotion write fails", async () => {
    // A logging or write failure must not lock an admin out mid-incident;
    // the allowlist already authorized them.
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    updateSetMock.mockRejectedValueOnce(new Error("db down"));
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).resolves.toBeTruthy();
  });

  it("rejects a workspace owner who is not on the allowlist", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "someone-else@example.com");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).rejects.toThrow(
      "Insufficient permissions"
    );
  });

  it("is closed by default when no allowlist is configured", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).rejects.toThrow(
      "Insufficient permissions"
    );
  });

  it("requires authentication first", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    getSessionMock.mockResolvedValue(null);

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("refuses an admin without two-step sign-in when the deployment requires it, before promoting them", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    vi.stubEnv("PLATFORM_ADMIN_REQUIRE_2FA", "true");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      code: "forbidden",
      message: expect.stringMatching(/two-step sign-in/),
    });
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it("passes an admin with two-step sign-in on when the deployment requires it", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "u@example.com");
    vi.stubEnv("PLATFORM_ADMIN_REQUIRE_2FA", "true");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: { ...userFixture, twoFactorEnabled: true },
    });

    await expect(requirePlatformAdmin()).resolves.toMatchObject({
      promoted: true,
    });
  });

  it("types a signed-in non-admin as forbidden", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "");
    getSessionMock.mockResolvedValue({
      session: sessionFixture,
      user: userFixture,
    });

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
