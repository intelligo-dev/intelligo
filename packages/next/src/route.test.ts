import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class AuthGuardError extends Error {
    constructor(
      readonly code: "unauthenticated" | "no_workspace" | "forbidden"
    ) {
      super(code);
    }
  }
  return {
    AuthGuardError,
    requireAuth: vi.fn(),
    requireWorkspace: vi.fn(),
    requireRole: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("@intelligo-dev/auth", () => ({
  requireAuth: mocks.requireAuth,
  requireWorkspace: mocks.requireWorkspace,
  requireRole: mocks.requireRole,
  isAuthGuardError: (error: unknown) => error instanceof mocks.AuthGuardError,
}));

import { currentLogContext } from "@intelligo-dev/core/logger";

import {
  executionRefusalResponse,
  withAuth,
  withCronSecret,
  withRole,
  withWorkspace,
} from "./route";

const request = new Request("https://app.test/api/thing");
const session = { session: { id: "s_1" }, user: { id: "u_1" } };
const workspaceContext = {
  ...session,
  workspace: { id: "ws_1", name: "Acme", slug: "acme" },
  membership: { id: "m_1", role: "owner" },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("withAuth", () => {
  it("runs the handler with the session, the request and the route context", async () => {
    mocks.requireAuth.mockResolvedValue(session);
    const handler = vi.fn(async () => Response.json({ ok: true }));
    const context = { params: Promise.resolve({ id: "1" }) };

    const response = await withAuth(handler)(request, context);

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(request, session, context);
  });

  it("answers 401 without calling the handler when there is no session", async () => {
    mocks.requireAuth.mockRejectedValue(
      new mocks.AuthGuardError("unauthenticated")
    );
    const handler = vi.fn();

    const response = await withAuth(handler)(request, undefined);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rethrows a guard failure that is not an auth guard error", async () => {
    const outage = new Error("database unreachable");
    mocks.requireAuth.mockRejectedValue(outage);

    await expect(withAuth(vi.fn())(request, undefined)).rejects.toBe(outage);
  });

  it("never maps the handler's own errors, auth guard errors included", async () => {
    mocks.requireAuth.mockResolvedValue(session);
    const inner = new mocks.AuthGuardError("forbidden");

    await expect(
      withAuth(async () => {
        throw inner;
      })(request, undefined)
    ).rejects.toBe(inner);
  });
});

describe("the request's id in the log", () => {
  const SECRET = "s".repeat(32);

  it("is on every line a guarded handler writes, taken from x-request-id", async () => {
    mocks.requireAuth.mockResolvedValue(session);
    let seen: unknown;
    const handler = withAuth(async () => {
      seen = currentLogContext()?.requestId;
      return new Response("ok");
    });

    await handler(
      new Request("https://app.test/api/thing", {
        headers: { "x-request-id": "edge-42" },
      }),
      {}
    );

    expect(seen).toBe("edge-42");
    expect(currentLogContext()).toBeUndefined();
  });

  it("is made up when the request brings none, a scheduled route's too", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const seen: unknown[] = [];
    const handler = withCronSecret(async () => {
      seen.push(currentLogContext()?.requestId);
      return new Response("ran");
    });
    const call = () =>
      handler(
        new Request("https://app.test/api/cron", {
          headers: { authorization: `Bearer ${SECRET}` },
        }),
        {}
      );

    await call();
    await call();
    vi.unstubAllEnvs();

    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]).not.toBe(seen[0]);
  });
});

describe("withWorkspace", () => {
  it("runs the handler with the workspace context", async () => {
    mocks.requireWorkspace.mockResolvedValue(workspaceContext);
    const handler = vi.fn(async () => new Response(null, { status: 204 }));

    const response = await withWorkspace(handler)(request, undefined);

    expect(response.status).toBe(204);
    expect(handler).toHaveBeenCalledWith(request, workspaceContext, undefined);
  });

  it("answers 403 when the caller has no workspace", async () => {
    mocks.requireWorkspace.mockRejectedValue(
      new mocks.AuthGuardError("no_workspace")
    );

    const response = await withWorkspace(vi.fn())(request, undefined);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "no_workspace" });
  });
});

describe("withRole", () => {
  it("checks the given roles and runs the handler with the workspace context", async () => {
    mocks.requireRole.mockResolvedValue(workspaceContext);
    const handler = vi.fn(async () => Response.json({ ok: true }));

    const response = await withRole(["owner", "admin"], handler)(
      request,
      undefined
    );

    expect(response.status).toBe(200);
    expect(mocks.requireRole).toHaveBeenCalledWith(["owner", "admin"]);
    expect(handler).toHaveBeenCalledWith(request, workspaceContext, undefined);
  });

  it("answers 403 when the member lacks the role", async () => {
    mocks.requireRole.mockRejectedValue(new mocks.AuthGuardError("forbidden"));
    const handler = vi.fn();

    const response = await withRole(["owner"], handler)(request, undefined);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("answers 401 when there is no session", async () => {
    mocks.requireRole.mockRejectedValue(
      new mocks.AuthGuardError("unauthenticated")
    );

    const response = await withRole(["member"], vi.fn())(request, undefined);

    expect(response.status).toBe(401);
  });
});

describe("withCronSecret", () => {
  const SECRET = "s".repeat(32);
  const handler = withCronSecret(async () => new Response("ran"));
  const call = (authorization?: string) =>
    handler(
      new Request("https://app.test/api/cron", {
        headers: authorization ? { authorization } : {},
      }),
      {}
    );

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("runs the handler for the scheduler's bearer", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const response = await call(`Bearer ${SECRET}`);
    expect(await response.text()).toBe("ran");
    vi.unstubAllEnvs();
  });

  it("answers 401 to a missing or wrong bearer", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await call()).status).toBe(401);
    expect((await call(`Bearer ${"x".repeat(32)}`)).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    vi.unstubAllEnvs();
  });

  it("answers 403 to everyone while the secret is unset or short", async () => {
    vi.stubEnv("CRON_SECRET", "short");
    expect((await call("Bearer short")).status).toBe(403);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(403);
    vi.unstubAllEnvs();
  });
});

describe("executionRefusalResponse", () => {
  it("answers 503 for what only the deployment can fix", async () => {
    const model = executionRefusalResponse({
      code: "unknown_model",
      reason: "x",
    });
    expect(model.status).toBe(503);
    expect(await model.json()).toEqual({
      error: "unavailable",
      code: "MODEL_UNAVAILABLE",
      reasonCode: "unknown_model",
    });
    const billing = executionRefusalResponse({
      code: "billing_not_configured",
    });
    expect(billing.status).toBe(503);
    expect((await billing.json()).code).toBe("BILLING_NOT_CONFIGURED");
  });

  it("answers 503 for the deployment's spend cap, and says when a daily one resets", async () => {
    const now = new Date("2026-03-01T23:59:30Z");
    const daily = executionRefusalResponse(
      {
        code: "spend_cap_reached",
        reason: "The deployment's daily spend cap is reached",
        retryAt: new Date("2026-03-02T00:00:00Z"),
      },
      now
    );
    expect(daily.status).toBe(503);
    expect(daily.headers.get("Retry-After")).toBe("30");
    expect(await daily.json()).toEqual({
      error: "unavailable",
      code: "SPEND_CAP_REACHED",
      reasonCode: "spend_cap_reached",
      retryAfterSeconds: 30,
    });

    // The total cap does not reset: nothing to wait for.
    const total = executionRefusalResponse({ code: "spend_cap_reached" });
    expect(total.status).toBe(503);
    expect(total.headers.get("Retry-After")).toBeNull();
    expect(await total.json()).toEqual({
      error: "unavailable",
      code: "SPEND_CAP_REACHED",
      reasonCode: "spend_cap_reached",
    });
  });

  it("never asks a caller to wait less than a second", () => {
    const now = new Date("2026-03-02T00:00:05Z");
    const late = executionRefusalResponse(
      { code: "spend_cap_reached", retryAt: new Date("2026-03-02T00:00:00Z") },
      now
    );
    expect(late.headers.get("Retry-After")).toBe("1");
  });

  it("answers 402 for what paying fixes, the engine's reason left out", async () => {
    const response = executionRefusalResponse({
      code: "insufficient_credits",
      reason: "Workspace ws-1 has 0 micros",
    });
    expect(response.status).toBe(402);
    const body = await response.json();
    expect(body).toEqual({
      error: "quota exceeded",
      code: "QUOTA_EXCEEDED",
      reasonCode: "insufficient_credits",
    });
    expect(executionRefusalResponse({}).status).toBe(402);
  });
});
