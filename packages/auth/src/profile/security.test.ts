/**
 * The account's own security: the sessions it is signed in from, and
 * ending them. Mocks `../helpers` (requireAuth) and
 * `../server` (the Better-Auth calls).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  listSessions: vi.fn(),
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
}));

vi.mock("@intelligo-dev/core/request-context", () => ({
  getRequestHeaders: async () => new Headers(),
}));

vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("../helpers", () => ({ requireAuth: mocks.requireAuth }));

vi.mock("../server", () => ({
  auth: {
    api: {
      listSessions: mocks.listSessions,
      revokeSession: mocks.revokeSession,
      revokeOtherSessions: mocks.revokeOtherSessions,
    },
  },
}));

import { isProfileServiceError } from "./errors";
import { createAccountSecurityService } from "./security";

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  token: `token-of-${id}`,
  userId: "user_1",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-03T10:00:00Z"),
  expiresAt: new Date("2026-12-10T10:00:00Z"),
  ipAddress: "203.0.113.7",
  userAgent: "Mozilla/5.0 (Macintosh)",
  ...extra,
});

function signedIn(session: Record<string, unknown> = {}) {
  mocks.requireAuth.mockResolvedValue({
    user: { id: "user_1", email: "u@example.com" },
    session: { id: "s_here", token: "token-of-s_here", ...session },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  mocks.listSessions.mockResolvedValue([row("s_here"), row("s_phone")]);
});

const failure = async (run: Promise<unknown>) => {
  const error = await run.catch((e: unknown) => e);
  expect(isProfileServiceError(error)).toBe(true);
  return error as { code: string };
};

describe("listSessions", () => {
  it("lists the account's sessions, this one first and marked, without their tokens", async () => {
    mocks.listSessions.mockResolvedValue([row("s_phone"), row("s_here")]);
    const sessions = await createAccountSecurityService().listSessions();

    expect(sessions.map((s) => [s.id, s.current])).toEqual([
      ["s_here", true],
      ["s_phone", false],
    ]);
    expect(sessions[1]).toEqual({
      id: "s_phone",
      current: false,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      lastActiveAt: new Date("2026-12-03T10:00:00Z"),
      expiresAt: new Date("2026-12-10T10:00:00Z"),
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0 (Macintosh)",
    });
    expect(JSON.stringify(sessions)).not.toContain("token-of");
  });

  it("leaves out a session an admin opened as this user", async () => {
    mocks.listSessions.mockResolvedValue([
      row("s_here"),
      row("s_admin", { impersonatedBy: "admin_1" }),
    ]);
    const sessions = await createAccountSecurityService().listSessions();
    expect(sessions.map((s) => s.id)).toEqual(["s_here"]);
  });

  it("is refused to someone who is not signed in", async () => {
    mocks.requireAuth.mockRejectedValue(new Error("no session"));
    const error = await failure(createAccountSecurityService().listSessions());
    expect(error.code).toBe("forbidden");
  });
});

describe("revokeSession", () => {
  it("ends one of the account's other sessions, found by its id", async () => {
    await createAccountSecurityService().revokeSession("s_phone");
    expect(mocks.revokeSession).toHaveBeenCalledWith(
      expect.objectContaining({ body: { token: "token-of-s_phone" } })
    );
  });

  it("does not end a session that is not the account's", async () => {
    const error = await failure(
      createAccountSecurityService().revokeSession("s_someone_else")
    );
    expect(error.code).toBe("session_not_found");
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("does not end the session it is called from: that is signing out", async () => {
    const error = await failure(
      createAccountSecurityService().revokeSession("s_here")
    );
    expect(error.code).toBe("invalid_input");
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });
});

describe("twoFactorEnabled", () => {
  it("is off for an account that never set an authenticator up", async () => {
    expect(await createAccountSecurityService().twoFactorEnabled()).toBe(false);
  });

  it("is on once the session's user says so", async () => {
    mocks.requireAuth.mockResolvedValue({
      user: { id: "user_1", twoFactorEnabled: true },
      session: { id: "s_here" },
    });
    expect(await createAccountSecurityService().twoFactorEnabled()).toBe(true);
  });
});

describe("revokeOtherSessions", () => {
  it("ends every session but this one", async () => {
    await createAccountSecurityService().revokeOtherSessions();
    expect(mocks.revokeOtherSessions).toHaveBeenCalledTimes(1);
  });

  it("is refused to an admin acting as the user", async () => {
    signedIn({ impersonatedBy: "admin_1" });
    const error = await failure(
      createAccountSecurityService().revokeOtherSessions()
    );
    expect(error.code).toBe("forbidden");
    expect(mocks.revokeOtherSessions).not.toHaveBeenCalled();
  });
});
