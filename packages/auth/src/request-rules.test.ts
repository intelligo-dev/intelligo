import { describe, expect, it } from "vitest";

import {
  newPasswordProblem,
  ownerOnly,
  passwordProblem,
} from "./request-rules";

describe("passwordProblem", () => {
  it("takes a password with both cases and a number", () => {
    expect(passwordProblem("Browser-Journey-0")).toBeNull();
  });

  it.each([
    ["shorter than 8", "Ab1"],
    ["longer than 128", `Ab1${"x".repeat(126)}`],
    ["without an upper-case letter", "password-1"],
    ["without a lower-case letter", "PASSWORD-1"],
    ["without a number", "Password-Only"],
  ])("refuses one %s", (_what, password) => {
    expect(passwordProblem(password)).toEqual(expect.any(String));
  });
});

describe("newPasswordProblem", () => {
  it.each([
    ["/sign-up/email", { password: "weak" }],
    ["/reset-password", { newPassword: "weak", token: "t" }],
    ["/change-password", { newPassword: "weak", currentPassword: "x" }],
    ["/set-password", { newPassword: "weak" }],
  ])("holds %s to the rule", (path, body) => {
    expect(newPasswordProblem(path, body, passwordProblem)).toEqual(
      expect.any(String)
    );
  });

  it("does not judge the password someone signs in with", () => {
    expect(
      newPasswordProblem(
        "/sign-in/email",
        { password: "weak" },
        passwordProblem
      )
    ).toBeNull();
  });

  it("does not judge the current password of a change", () => {
    expect(
      newPasswordProblem(
        "/change-password",
        { currentPassword: "weak", newPassword: "Stronger-One-1" },
        passwordProblem
      )
    ).toBeNull();
  });

  it("uses the product's rule when it gives one", () => {
    const longOnly = (password: string) =>
      password.length < 16 ? "too short" : null;
    expect(
      newPasswordProblem("/sign-up/email", { password: "Ab1-Ab1-" }, longOnly)
    ).toBe("too short");
    expect(
      newPasswordProblem(
        "/sign-up/email",
        { password: "all lower case and long" },
        longOnly
      )
    ).toBeNull();
  });
});

describe("ownerOnly", () => {
  it.each([
    "/change-password",
    "/set-password",
    "/change-email",
    "/delete-user",
    "/revoke-session",
    "/revoke-sessions",
    "/revoke-other-sessions",
    "/two-factor/enable",
    "/two-factor/disable",
    "/two-factor/generate-backup-codes",
    "/unlink-account",
  ])("keeps %s for the account's owner", (path) => {
    expect(ownerOnly(path)).toBe(true);
  });

  it.each(["/sign-out", "/get-session", "/list-sessions", "/update-user"])(
    "leaves %s to an admin acting as the user",
    (path) => {
      expect(ownerOnly(path)).toBe(false);
    }
  );
});
