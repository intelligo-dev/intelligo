/**
 * The security-event port: what a workspace's own people did to its
 * membership and ownership, handed to whatever the composition root
 * bound. The user's action has already happened when it fires, so a
 * handler that fails must not undo or fail it.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }),
}));

import {
  emitSecurityEvent,
  setSecurityEventHandler,
  type SecurityEvent,
} from "./security-events";

const event: SecurityEvent = {
  action: "member.removed",
  workspaceId: "ws-1",
  actorId: "u-1",
  resource: { kind: "member", id: "mem-2" },
};

afterEach(() => {
  setSecurityEventHandler(null);
  warn.mockReset();
});

describe("emitSecurityEvent", () => {
  it("hands the event to the bound handler", async () => {
    const handler = vi.fn(async () => {});
    setSecurityEventHandler(handler);

    await emitSecurityEvent(event);

    expect(handler).toHaveBeenCalledWith({ ...event, impersonatedBy: null });
  });

  it("does nothing when no handler is bound", async () => {
    await expect(emitSecurityEvent(event)).resolves.toBeUndefined();
  });

  it("does not fail the action when the handler does, and says so in the log", async () => {
    setSecurityEventHandler(async () => {
      throw new Error("audit store down");
    });

    await expect(emitSecurityEvent(event)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      "Security event not recorded",
      expect.objectContaining({ action: "member.removed" })
    );
  });

  it("says who a platform admin was acting as, from the session", async () => {
    const seen: SecurityEvent[] = [];
    setSecurityEventHandler(async (e) => void seen.push(e));

    await emitSecurityEvent(event, { impersonatedBy: "admin-1" });
    await emitSecurityEvent(event, { impersonatedBy: null });
    await emitSecurityEvent(event, undefined);

    expect(seen.map((e) => e.impersonatedBy)).toEqual(["admin-1", null, null]);
  });
});
