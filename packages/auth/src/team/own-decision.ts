/**
 * Two checks every team method runs before it acts: that what it was
 * given is well formed, and that the decision is the caller's to make.
 */

import type { ZodType } from "zod";

import { isImpersonating } from "../impersonating";
import { TeamServiceError, isTeamServiceError } from "./errors";

/** Maps requireAuth/requireWorkspace/requireRole failures to `forbidden`. */
export function toForbidden(error: unknown): TeamServiceError {
  if (isTeamServiceError(error)) return error;
  return new TeamServiceError(
    "forbidden",
    error instanceof Error ? error.message : String(error),
    { cause: error }
  );
}

/** @throws {TeamServiceError} `invalid_input`, naming what the schema refused. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new TeamServiceError(
      "invalid_input",
      result.error.issues.map((issue) => issue.message).join("; ") ||
        "Invalid input",
      { cause: result.error }
    );
  }
  return result.data;
}

/**
 * What a workspace decides about its own people: who belongs, in what
 * role, and who owns it. A platform admin acting as a user may look and
 * may act for them; these are not theirs to decide in someone else's
 * name, so they are refused for the length of the impersonation, as the
 * money transports are.
 *
 * @throws {TeamServiceError} `forbidden`, while the session is an
 *   impersonated one.
 */
export function refuseWhileImpersonating(session: object | undefined): void {
  if (isImpersonating(session ?? {})) {
    throw new TeamServiceError(
      "forbidden",
      "Not available while a platform admin is acting as this user."
    );
  }
}
