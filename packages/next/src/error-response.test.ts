/**
 * A Route Handler's `catch`: a typed error of the framework's becomes a
 * status and its code, and anything else is logged and answered as a
 * 500 that says nothing of what went wrong.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({ error: logged.error }),
}));

import { errorResponse } from "./error-response";

/** A typed error as the packages throw them: a name and a code. */
function typed(name: string, code: string, message = "internal detail") {
  const error = new Error(message) as Error & { code: string };
  error.name = name;
  error.code = code;
  return error;
}

const answer = async (error: unknown) => {
  const response = errorResponse(error);
  return { status: response.status, body: await response.json() };
};

beforeEach(() => logged.error.mockClear());

describe("errorResponse", () => {
  it("answers a guard's refusal as the guards do", async () => {
    expect(await answer(typed("AuthGuardError", "unauthenticated"))).toEqual({
      status: 401,
      body: { error: "unauthenticated" },
    });
    expect((await answer(typed("AuthGuardError", "no_workspace"))).status).toBe(
      403
    );
    expect((await answer(typed("AuthGuardError", "forbidden"))).status).toBe(
      403
    );
    expect(logged.error).not.toHaveBeenCalled();
  });

  it.each([
    ["ConversationServiceError", "not_found", 404],
    ["TeamServiceError", "invitation_not_found", 404],
    ["BillingServiceError", "payment_not_found", 404],
    ["DocumentServiceError", "forbidden", 403],
    ["ConversationServiceError", "sharing_off", 403],
    ["WorkspaceServiceError", "invalid_input", 400],
    ["BillingServiceError", "invalid_plan", 400],
    ["ProfileServiceError", "reauthentication_required", 401],
    ["TeamServiceError", "already_member", 409],
    ["ExecutionError", "request_id_taken", 409],
    ["TeamServiceError", "rate_limited", 429],
    ["TeamServiceError", "member_limit_reached", 403],
  ])("answers %s %s as %i with the code alone", async (name, code, status) => {
    expect(await answer(typed(name, code))).toEqual({
      status,
      body: { error: code },
    });
    // What a caller did wrong is not a fault of the server's.
    expect(logged.error).not.toHaveBeenCalled();
  });

  it("answers a typed error it has no status for as a bad request, with its code", async () => {
    expect(await answer(typed("TeamServiceError", "a_new_code"))).toEqual({
      status: 400,
      body: { error: "a_new_code" },
    });
  });

  it.each([
    ["IdentityServiceError", "database_error", 500],
    ["BillingServiceError", "provider_error", 502],
  ])(
    "answers %s %s as %i, and logs it: the caller did nothing wrong",
    async (name, code, status) => {
      const error = typed(name, code);
      expect(await answer(error)).toEqual({ status, body: { error: code } });
      expect(logged.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ error })
      );
    }
  );

  it("logs anything else and answers 500 without its text", async () => {
    const error = new Error("connect ECONNREFUSED 10.0.0.5:5432");

    const { status, body } = await answer(error);

    expect(status).toBe(500);
    expect(body).toEqual({ error: "internal_error" });
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(logged.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ error })
    );
  });

  it("does not take an error's word for it: a name the framework does not use is not typed", async () => {
    expect(await answer(typed("MyError", "not_found"))).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
    // Nor a code that is not a plain word.
    expect(
      (await answer(typed("TeamServiceError", "<script>alert(1)</script>")))
        .body
    ).toEqual({ error: "internal_error" });
  });

  it("handles what is thrown that is not an error", async () => {
    for (const thrown of ["nope", null, undefined, { code: "not_found" }]) {
      expect((await answer(thrown)).status).toBe(500);
    }
  });

  it("never sends the error's message", async () => {
    const response = errorResponse(
      typed("ConversationServiceError", "not_found", "no row c-123 for u-9")
    );
    expect(await response.text()).not.toContain("c-123");
  });
});
