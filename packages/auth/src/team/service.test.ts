/**
 * Mocks `../helpers` (requireAuth/requireWorkspace/requireRole),
 * `../server` (auth.api.getFullOrganization/getSession), and
 * `../org-api` (orgApi).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vi.mock factories are hoisted above the file's static imports, so
// anything they reference must be born inside vi.hoisted (see
// helpers.test.ts for the same note).
const mocks = vi.hoisted(() => {
  const requireAuth = vi.fn();
  const requireRole = vi.fn();
  const requireWorkspace = vi.fn();
  const headersMock = vi.fn(async () => new Headers());

  const getFullOrganization = vi.fn();
  /** Owners of a workspace whose accounts are not scheduled for deletion. */
  const stayingOwners = vi.fn();
  const getSession = vi.fn();
  /** `count(*)` of the target workspace's members, read on accept. */
  const memberCount = vi.fn();
  /** The invitation rows `getUserInvitations` reads beside the org API. */
  const invitationRows = vi.fn((): unknown[] => []);

  const orgApi = {
    "/organization/invite-member": vi.fn(),
    "/organization/accept-invitation": vi.fn(),
    "/organization/reject-invitation": vi.fn(),
    "/organization/cancel-invitation": vi.fn(),
    "/organization/remove-member": vi.fn(),
    "/organization/update-member-role": vi.fn(),
    "/organization/leave": vi.fn(),
    "/organization/list": vi.fn(),
    "/organization/set-active": vi.fn(),
    "/organization/list-user-invitations": vi.fn(),
  };

  return {
    requireAuth,
    requireRole,
    requireWorkspace,
    headersMock,
    getFullOrganization,
    stayingOwners,
    getSession,
    memberCount,
    invitationRows,
    orgApi,
  };
});

vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        // The invitations' own rows, joined to who sent each.
        leftJoin: () => ({
          where: async () => mocks.invitationRows(),
        }),
        // Awaited: the member count. `.limit()`: an accepted invitation's
        // product fields, of which these tests carry none.
        where: () =>
          Object.assign(Promise.resolve([{ n: mocks.memberCount() }]), {
            limit: async () => [],
          }),
      }),
    }),
  },
}));
vi.mock("@intelligo-dev/core/db/schema", () => ({
  member: { organizationId: "organization_id", userId: "user_id" },
  invitation: {
    id: "id",
    organizationId: "organization_id",
    inviterId: "inviter_id",
    productFields: "product_fields",
  },
  users: { id: "id", name: "name", email: "email" },
}));

vi.mock("@intelligo-dev/core/request-context", () => ({
  getRequestHeaders: mocks.headersMock,
}));

vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("../workspace/ownership", () => ({
  countStayingOwners: mocks.stayingOwners,
}));

vi.mock("../helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireRole: mocks.requireRole,
  requireWorkspace: mocks.requireWorkspace,
}));

vi.mock("../server", () => ({
  auth: {
    api: {
      getFullOrganization: mocks.getFullOrganization,
      getSession: mocks.getSession,
    },
  },
}));

vi.mock("../org-api", () => ({
  orgApi: mocks.orgApi,
}));

import {
  setSecurityEventHandler,
  type SecurityEvent,
} from "../security-events";
import { createTeamService } from "./service";
import { isTeamServiceError } from "./errors";

const baseCtx = {
  workspace: { id: "ws-1", name: "Acme" },
  user: { id: "u-1", name: "User One", email: "u@example.com" },
  membership: { id: "mem-self", role: "owner" },
};

beforeEach(() => {
  vi.resetAllMocks();

  mocks.headersMock.mockImplementation(async () => new Headers());
  mocks.requireAuth.mockResolvedValue(baseCtx);
  mocks.requireWorkspace.mockResolvedValue(baseCtx);
  mocks.requireRole.mockResolvedValue(baseCtx);

  for (const key of Object.keys(mocks.orgApi) as Array<
    keyof typeof mocks.orgApi
  >) {
    mocks.orgApi[key].mockResolvedValue({});
  }
  mocks.orgApi["/organization/list-user-invitations"].mockResolvedValue([
    { id: "inv-1", organizationId: "ws-1" },
  ]);
  mocks.getFullOrganization.mockResolvedValue({
    id: "ws-1",
    name: "Acme",
    members: [{ userId: "u-1", role: "member" }],
  });
});

describe("listMembers + listInvitations", () => {
  it("returns members from the active org", async () => {
    mocks.getFullOrganization.mockResolvedValue({
      members: [{ userId: "u-1", role: "owner" }],
      invitations: [],
    });
    const service = createTeamService();

    expect(await service.listMembers()).toHaveLength(1);
  });

  it("returns invitations from the active org", async () => {
    mocks.getFullOrganization.mockResolvedValue({
      members: [],
      invitations: [
        { id: "inv-1", email: "a@test.com", status: "pending" },
        { id: "inv-2", email: "b@test.com", status: "canceled" },
        { id: "inv-3", email: "c@test.com", status: "accepted" },
      ],
    });
    const service = createTeamService();

    expect((await service.listInvitations()).map((i) => i.id)).toEqual([
      "inv-1",
    ]);
  });

  it("throws a forbidden TeamServiceError when there is no active workspace", async () => {
    mocks.requireWorkspace.mockRejectedValue(new Error("No active workspace"));
    const service = createTeamService();

    await expect(service.listMembers()).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(service.listInvitations()).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});

describe("inviteMember", () => {
  it("requires owner/admin", async () => {
    const service = createTeamService();
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });

    await service.inviteMember({ email: "new@test.com", role: "member" });

    expect(mocks.requireRole).toHaveBeenCalledWith(["owner", "admin"]);
  });

  it("rejects a plain member with a forbidden TeamServiceError", async () => {
    mocks.requireRole.mockRejectedValue(new Error("Insufficient permissions"));
    const service = createTeamService();

    const err = await service
      .inviteMember({ email: "new@test.com", role: "member" })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("forbidden");
    expect(mocks.orgApi["/organization/invite-member"]).not.toHaveBeenCalled();
  });

  it.each([
    ["USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION", "already_invited"],
    ["USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", "already_member"],
  ])("answers %s as %s, not as a provider failure", async (code, expected) => {
    mocks.orgApi["/organization/invite-member"].mockRejectedValue(
      Object.assign(new Error("refused by the organization plugin"), {
        status: "BAD_REQUEST",
        body: { code, message: "refused by the organization plugin" },
      })
    );
    const sendInvitationEmail = vi.fn();
    const service = createTeamService({ sendInvitationEmail });

    const err = await service
      .inviteMember({ email: "again@test.com", role: "member" })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe(expected);
    expect(sendInvitationEmail).not.toHaveBeenCalled();
  });

  it("answers an unverified address asking for its invitations as email_not_verified, not as a provider failure", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockRejectedValue(
      Object.assign(new Error("Email verification required"), {
        status: "FORBIDDEN",
        body: { code: "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION" },
      })
    );
    const service = createTeamService({ sendInvitationEmail: vi.fn() });

    const err = await service.getUserInvitations().catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("email_not_verified");
  });

  it("still answers any other invite failure as a provider failure", async () => {
    mocks.orgApi["/organization/invite-member"].mockRejectedValue(
      Object.assign(new Error("upstream"), {
        body: { code: "SOMETHING_ELSE" },
      })
    );
    const err = await createTeamService()
      .inviteMember({ email: "new@test.com", role: "member" })
      .catch((e) => e);
    expect(err.code).toBe("provider_error");
  });

  it("refuses as rate_limited when the invitation-rate port says so", async () => {
    const checkInvitationRate = vi.fn().mockResolvedValue({ allowed: false });
    const service = createTeamService({ checkInvitationRate });

    const err = await service
      .inviteMember({ email: "new@test.com", role: "member" })
      .catch((e) => e);

    expect(err.code).toBe("rate_limited");
    expect(checkInvitationRate).toHaveBeenCalledWith({
      userId: "u-1",
      workspaceId: "ws-1",
    });
    expect(mocks.orgApi["/organization/invite-member"]).not.toHaveBeenCalled();
  });

  it("is unlimited when no checkMemberLimit port is bound", async () => {
    const service = createTeamService(); // no ports
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });

    const result = await service.inviteMember({
      email: "new@test.com",
      role: "member",
    });

    expect(result).toEqual({ id: "inv-1" });
    expect(mocks.orgApi["/organization/invite-member"]).toHaveBeenCalled();
  });

  it("enforces the member limit when the port disallows", async () => {
    const checkMemberLimit = vi.fn().mockResolvedValue({
      allowed: false,
      limit: 2,
    });
    const service = createTeamService({ checkMemberLimit });

    const err = await service
      .inviteMember({ email: "new@test.com", role: "member" })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("member_limit_reached");
    expect(err.meta).toEqual({ limit: 2 });
    expect(mocks.orgApi["/organization/invite-member"]).not.toHaveBeenCalled();
  });

  it("counts pending invitations as seats", async () => {
    const checkMemberLimit = vi.fn().mockResolvedValue({
      allowed: true,
      limit: 5,
    });
    mocks.getFullOrganization.mockResolvedValue({
      members: [{ userId: "a" }, { userId: "b" }],
      invitations: [
        { status: "pending", expiresAt: new Date(Date.now() + 60_000) },
        { status: "pending", expiresAt: new Date(Date.now() - 60_000) },
        { status: "accepted", expiresAt: new Date(Date.now() + 60_000) },
      ],
    });
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({ id: "i" });
    const service = createTeamService({ checkMemberLimit });

    await service.inviteMember({ email: "new@test.com", role: "member" });

    // Two members and the one invitation still open.
    expect(checkMemberLimit).toHaveBeenCalledWith(expect.any(String), 3);
  });

  it("proceeds when the limit port allows", async () => {
    const checkMemberLimit = vi.fn().mockResolvedValue({
      allowed: true,
      limit: 5,
    });
    const service = createTeamService({ checkMemberLimit });
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-2",
    });

    const result = await service.inviteMember({
      email: "new@test.com",
      role: "member",
    });

    expect(checkMemberLimit).toHaveBeenCalledWith("ws-1", 1);
    expect(result).toEqual({ id: "inv-2" });
  });

  it("throws invalid_input for a bad email and never calls orgApi", async () => {
    const service = createTeamService();

    const err = await service
      .inviteMember({ email: "not-an-email", role: "member" })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("invalid_input");
    expect(mocks.orgApi["/organization/invite-member"]).not.toHaveBeenCalled();
  });

  it("does not send an email when no sendInvitationEmail port is bound (Better-Auth's org-plugin hook already sends it)", async () => {
    const service = createTeamService(); // no ports at all
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });

    await expect(
      service.inviteMember({ email: "new@test.com", role: "member" })
    ).resolves.toBeTruthy();
    // Nothing to assert on directly: this does not throw and calls no
    // email port, because the org plugin's own hook sends the email.
  });

  it("calls sendInvitationEmail when the port IS explicitly bound (opt-in, for a consumer that disables the org-plugin hook)", async () => {
    const sendInvitationEmail = vi.fn().mockResolvedValue(undefined);
    const service = createTeamService({ sendInvitationEmail });
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });

    await service.inviteMember({ email: "new@test.com", role: "member" });

    expect(sendInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "new@test.com",
        inviterName: "User One",
        workspaceName: "Acme",
        invitationId: "inv-1",
        role: "member",
      })
    );
  });

  it("logs but does not fail inviteMember when the bound sendInvitationEmail port rejects", async () => {
    const sendInvitationEmail = vi
      .fn()
      .mockRejectedValue(new Error("smtp down"));
    const service = createTeamService({ sendInvitationEmail });
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });

    await expect(
      service.inviteMember({ email: "new@test.com", role: "member" })
    ).resolves.toEqual({ id: "inv-1" });
  });

  it("wraps an org-api failure as provider_error", async () => {
    mocks.orgApi["/organization/invite-member"].mockRejectedValue(
      new Error("USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION")
    );
    const service = createTeamService();

    const err = await service
      .inviteMember({ email: "new@test.com", role: "member" })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("provider_error");
  });
});

describe("acceptInvitation", () => {
  it("accepts and notifies via the port, fire-and-forget", async () => {
    mocks.getSession.mockResolvedValue({
      session: {},
      user: { name: "Newbie", email: "n@test.com" },
    });
    mocks.getFullOrganization.mockResolvedValue({
      id: "ws-1",
      name: "Acme",
      members: [
        { userId: "owner-1", role: "owner" },
        { userId: "u-1", role: "member" },
      ],
    });
    const notifyMemberJoined = vi.fn().mockResolvedValue(undefined);
    const service = createTeamService({ notifyMemberJoined });

    await service.acceptInvitation("inv-1");

    // notifyMemberJoined is invoked but not necessarily awaited by the
    // caller; give the fire-and-forget promise a tick.
    await new Promise((r) => setTimeout(r, 0));
    expect(notifyMemberJoined).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        ownerId: "owner-1",
        memberEmail: "n@test.com",
      })
    );
  });

  it("refuses to accept once the workspace is at its member limit", async () => {
    mocks.memberCount.mockReturnValue(3);
    const checkMemberLimit = vi.fn().mockResolvedValue({
      allowed: false,
      limit: 3,
    });
    const service = createTeamService({ checkMemberLimit });

    const err = await service.acceptInvitation("inv-1").catch((e) => e);

    expect(err.code).toBe("member_limit_reached");
    expect(checkMemberLimit).toHaveBeenCalledWith("ws-1", 3);
    expect(
      mocks.orgApi["/organization/accept-invitation"]
    ).not.toHaveBeenCalled();
  });

  it("rejects with invitation_not_found when the id is not in the caller's pending list", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockResolvedValue([
      { id: "some-other-inv", organizationId: "ws-1" },
    ]);
    const service = createTeamService();

    const err = await service.acceptInvitation("inv-1").catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("invitation_not_found");
    expect(
      mocks.orgApi["/organization/accept-invitation"]
    ).not.toHaveBeenCalled();
  });

  it("rejects with accept_verification_failed when the post-check membership is missing", async () => {
    // Passes the pre-check (inv-1 is pending) but the post-accept
    // membership lookup does not include the caller.
    mocks.getFullOrganization.mockResolvedValue({
      id: "ws-1",
      members: [{ userId: "someone-else", role: "member" }],
    });
    const service = createTeamService();

    const err = await service.acceptInvitation("inv-1").catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("accept_verification_failed");
  });

  it("still succeeds when the notify port throws (non-blocking)", async () => {
    mocks.getSession.mockRejectedValue(new Error("boom"));
    const service = createTeamService({
      notifyMemberJoined: vi.fn().mockRejectedValue(new Error("boom")),
    });

    await expect(service.acceptInvitation("inv-1")).resolves.toBeUndefined();
  });

  it("still succeeds when there is no notifyMemberJoined port bound", async () => {
    const service = createTeamService();

    await expect(service.acceptInvitation("inv-1")).resolves.toBeUndefined();
  });

  it("wraps an accept-invitation API failure as provider_error", async () => {
    mocks.orgApi["/organization/accept-invitation"].mockRejectedValue(
      new Error("boom")
    );
    const service = createTeamService();

    const err = await service.acceptInvitation("inv-1").catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("provider_error");
  });

  it("throws invalid_input for an empty invitation id", async () => {
    const service = createTeamService();

    const err = await service.acceptInvitation("").catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("invalid_input");
  });
});

describe("rejectInvitation + cancelInvitation", () => {
  it("rejectInvitation happy path", async () => {
    const service = createTeamService();

    await expect(service.rejectInvitation("inv-1")).resolves.toBeUndefined();
    expect(mocks.orgApi["/organization/reject-invitation"]).toHaveBeenCalled();
  });

  it("rejectInvitation rejects unknown invitation ids", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockResolvedValue([]);
    const service = createTeamService();

    const err = await service.rejectInvitation("inv-1").catch((e) => e);

    expect(err.code).toBe("invitation_not_found");
  });

  it("cancelInvitation requires owner/admin", async () => {
    const service = createTeamService();

    await service.cancelInvitation("inv-1");

    expect(mocks.requireRole).toHaveBeenCalledWith(["owner", "admin"]);
  });

  it("cancelInvitation propagates role-check failure as forbidden", async () => {
    mocks.requireRole.mockRejectedValue(new Error("Insufficient permissions"));
    const service = createTeamService();

    const err = await service.cancelInvitation("inv-1").catch((e) => e);

    expect(err.code).toBe("forbidden");
  });
});

describe("while a platform admin is acting as the user", () => {
  // Support may look and act for someone. Who belongs to a workspace
  // and who owns it are that workspace's own decisions.
  const impersonated = {
    ...baseCtx,
    session: { id: "s-1", impersonatedBy: "admin-1" },
  };

  it.each([
    [
      "removeMember",
      (service: ReturnType<typeof createTeamService>) =>
        service.removeMember("mem-2"),
    ],
    [
      "updateMemberRole",
      (service: ReturnType<typeof createTeamService>) =>
        service.updateMemberRole({ memberId: "mem-2", role: "admin" }),
    ],
    [
      "transferOwnership",
      (service: ReturnType<typeof createTeamService>) =>
        service.transferOwnership("mem-2"),
    ],
  ])("%s is refused and changes nothing", async (_name, act) => {
    mocks.requireRole.mockResolvedValue(impersonated);

    const err = await act(createTeamService()).catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("forbidden");
    expect(mocks.orgApi["/organization/remove-member"]).not.toHaveBeenCalled();
    expect(
      mocks.orgApi["/organization/update-member-role"]
    ).not.toHaveBeenCalled();
  });

  it("the same calls go through for the user themselves", async () => {
    mocks.requireRole.mockResolvedValue({
      ...baseCtx,
      session: { id: "s-1", impersonatedBy: null },
    });
    const service = createTeamService();

    await service.removeMember("mem-2");
    await service.updateMemberRole({ memberId: "mem-2", role: "admin" });

    expect(mocks.orgApi["/organization/remove-member"]).toHaveBeenCalled();
    expect(mocks.orgApi["/organization/update-member-role"]).toHaveBeenCalled();
  });

  it("inviting and cancelling an invitation stay open: both can be undone", async () => {
    mocks.requireRole.mockResolvedValue(impersonated);
    const service = createTeamService();

    await service.cancelInvitation("inv-1");

    expect(mocks.orgApi["/organization/cancel-invitation"]).toHaveBeenCalled();
  });
});

describe("what the workspace's people did is said to the security-event port", () => {
  const events: SecurityEvent[] = [];

  beforeEach(() => {
    events.length = 0;
    setSecurityEventHandler(async (event) => void events.push(event));
  });
  afterEach(() => setSecurityEventHandler(null));

  it("a removal, a role change, a cancelled invitation and a transfer", async () => {
    const service = createTeamService();

    await service.removeMember("mem-2");
    await service.updateMemberRole({ memberId: "mem-3", role: "admin" });
    await service.cancelInvitation("inv-9");
    await service.transferOwnership("mem-4");

    expect(events).toEqual([
      {
        action: "member.removed",
        workspaceId: "ws-1",
        actorId: "u-1",
        impersonatedBy: null,
        resource: { kind: "member", id: "mem-2" },
      },
      {
        action: "member.role_changed",
        workspaceId: "ws-1",
        actorId: "u-1",
        impersonatedBy: null,
        resource: { kind: "member", id: "mem-3" },
        metadata: { role: "admin" },
      },
      {
        action: "invitation.cancelled",
        workspaceId: "ws-1",
        actorId: "u-1",
        impersonatedBy: null,
        resource: { kind: "invitation", id: "inv-9" },
      },
      {
        action: "workspace.ownership_transferred",
        workspaceId: "ws-1",
        actorId: "u-1",
        impersonatedBy: null,
        resource: { kind: "member", id: "mem-4" },
      },
    ]);
  });

  it("an invitation, by its id and role and not by the address invited", async () => {
    mocks.orgApi["/organization/invite-member"].mockResolvedValue({
      id: "inv-1",
    });
    const service = createTeamService();

    await service.inviteMember({ email: "new@example.com", role: "member" });

    expect(events).toEqual([
      {
        action: "member.invited",
        workspaceId: "ws-1",
        actorId: "u-1",
        impersonatedBy: null,
        resource: { kind: "invitation", id: "inv-1" },
        metadata: { role: "member" },
      },
    ]);
  });

  it("nothing for a change that was refused", async () => {
    mocks.orgApi["/organization/remove-member"].mockRejectedValue(
      new Error("member not found")
    );
    const service = createTeamService();

    await service.removeMember("mem-2").catch(() => {});

    expect(events).toEqual([]);
  });

  it("a handler that fails does not fail the removal", async () => {
    setSecurityEventHandler(async () => {
      throw new Error("audit store down");
    });
    const service = createTeamService();

    await expect(service.removeMember("mem-2")).resolves.toBeUndefined();
  });
});

describe("removeMember + updateMemberRole", () => {
  it("removeMember requires owner/admin", async () => {
    const service = createTeamService();

    await service.removeMember("mem-1");

    expect(mocks.requireRole).toHaveBeenCalledWith(["owner", "admin"]);
  });

  it("removeMember refuses the caller's own membership, by id or email", async () => {
    const service = createTeamService();

    for (const self of ["mem-self", "u@example.com", "U@Example.com"]) {
      const err = await service.removeMember(self).catch((e) => e);
      expect(err.code).toBe("forbidden");
    }
    expect(mocks.orgApi["/organization/remove-member"]).not.toHaveBeenCalled();
  });

  it("removeMember is forbidden for a plain member", async () => {
    mocks.requireRole.mockRejectedValue(new Error("Insufficient permissions"));
    const service = createTeamService();

    const err = await service.removeMember("mem-1").catch((e) => e);

    expect(err.code).toBe("forbidden");
  });

  it("updateMemberRole validates body before calling orgApi", async () => {
    const service = createTeamService();

    await service.updateMemberRole({ memberId: "mem-1", role: "admin" });

    expect(
      mocks.orgApi["/organization/update-member-role"]
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ memberId: "mem-1", role: "admin" }),
      })
    );
  });

  it("updateMemberRole rejects an invalid role as invalid_input", async () => {
    const service = createTeamService();

    const err = await service
      .updateMemberRole({
        memberId: "mem-1",
        role: "not-a-role" as unknown as "admin",
      })
      .catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("invalid_input");
  });
});

describe("leaveWorkspace", () => {
  const twoWorkspaces = [{ id: "ws-1" }, { id: "ws-2" }];
  beforeEach(() => {
    mocks.orgApi["/organization/list"].mockResolvedValue(twoWorkspaces);
  });

  it("blocks the sole owner from leaving", async () => {
    mocks.requireWorkspace.mockResolvedValue({
      ...baseCtx,
      membership: { role: "owner" },
    });
    mocks.stayingOwners.mockResolvedValue(1);
    const service = createTeamService();

    const err = await service.leaveWorkspace().catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("sole_owner");
    expect(mocks.orgApi["/organization/leave"]).not.toHaveBeenCalled();
  });

  it("blocks an owner from leaving when the only other owner's account is being deleted", async () => {
    mocks.requireWorkspace.mockResolvedValue({
      ...baseCtx,
      membership: { role: "owner" },
    });
    // Two owner rows; one account is scheduled for deletion.
    mocks.getFullOrganization.mockResolvedValue({
      members: [
        { userId: "u-1", role: "owner" },
        { userId: "u-2", role: "owner" },
      ],
    });
    mocks.stayingOwners.mockResolvedValue(1);
    const service = createTeamService();

    const err = await service.leaveWorkspace().catch((e) => e);

    expect(err.code).toBe("sole_owner");
    expect(mocks.stayingOwners).toHaveBeenCalledWith("ws-1");
    expect(mocks.orgApi["/organization/leave"]).not.toHaveBeenCalled();
  });

  it("refuses to leave the caller's only workspace", async () => {
    mocks.requireWorkspace.mockResolvedValue({
      ...baseCtx,
      membership: { role: "member" },
    });
    mocks.orgApi["/organization/list"].mockResolvedValue([{ id: "ws-1" }]);
    const service = createTeamService();

    const err = await service.leaveWorkspace().catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("last_workspace");
    expect(mocks.orgApi["/organization/leave"]).not.toHaveBeenCalled();
  });

  it("allows leaving when another owner exists and switches active workspace", async () => {
    mocks.requireWorkspace.mockResolvedValue({
      ...baseCtx,
      membership: { role: "owner" },
    });
    mocks.stayingOwners.mockResolvedValue(2);
    mocks.orgApi["/organization/list"]
      .mockResolvedValueOnce(twoWorkspaces)
      .mockResolvedValueOnce([{ id: "ws-2" }]);
    const service = createTeamService();

    await service.leaveWorkspace();

    expect(mocks.orgApi["/organization/leave"]).toHaveBeenCalled();
    expect(mocks.orgApi["/organization/set-active"]).toHaveBeenCalledWith(
      expect.objectContaining({ body: { organizationId: "ws-2" } })
    );
  });

  it("skips set-active when no other workspace exists after leaving", async () => {
    mocks.requireWorkspace.mockResolvedValue({
      ...baseCtx,
      membership: { role: "member" },
    });
    mocks.orgApi["/organization/list"]
      .mockResolvedValueOnce(twoWorkspaces)
      .mockResolvedValueOnce([]);
    const service = createTeamService();

    await service.leaveWorkspace();

    expect(mocks.orgApi["/organization/set-active"]).not.toHaveBeenCalled();
  });
});

describe("transferOwnership", () => {
  it("requires owner and promotes the target", async () => {
    const service = createTeamService();

    await service.transferOwnership("mem-2");

    expect(mocks.requireRole).toHaveBeenCalledWith(["owner"]);
    expect(
      mocks.orgApi["/organization/update-member-role"]
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ memberId: "mem-2", role: "owner" }),
      })
    );
  });

  it("is forbidden for a non-owner (admin included)", async () => {
    mocks.requireRole.mockRejectedValue(new Error("Insufficient permissions"));
    const service = createTeamService();

    const err = await service.transferOwnership("mem-2").catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("forbidden");
  });
});

describe("getUserInvitations", () => {
  it("returns the list from the org plugin", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockResolvedValue([
      { id: "inv-1" },
    ]);
    const service = createTeamService();

    const result = await service.getUserInvitations();

    expect(result).toHaveLength(1);
  });

  it("names who sent each invitation and carries its product fields", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockResolvedValue([
      { id: "inv-1" },
      { id: "inv-2", inviterEmail: "kept@example.test" },
    ]);
    mocks.invitationRows.mockReturnValueOnce([
      {
        id: "inv-1",
        inviterName: "Ada",
        inviterEmail: "ada@example.test",
        productFields: { relation: "parent" },
      },
      {
        id: "inv-2",
        inviterName: null,
        inviterEmail: "row@example.test",
        productFields: null,
      },
    ]);

    const result = await createTeamService().getUserInvitations();

    expect(result[0]).toMatchObject({
      id: "inv-1",
      inviterName: "Ada",
      inviterEmail: "ada@example.test",
      productFields: { relation: "parent" },
    });
    // The organization API's own answer wins where it has one.
    expect(result[1]).toMatchObject({
      id: "inv-2",
      inviterEmail: "kept@example.test",
    });
    expect(result[1]?.inviterName).toBeUndefined();
    expect(result[1]?.productFields).toBeUndefined();
  });

  it("wraps a provider failure as provider_error", async () => {
    mocks.orgApi["/organization/list-user-invitations"].mockRejectedValue(
      new Error("boom")
    );
    const service = createTeamService();

    const err = await service.getUserInvitations().catch((e) => e);

    expect(isTeamServiceError(err)).toBe(true);
    expect(err.code).toBe("provider_error");
  });
});
