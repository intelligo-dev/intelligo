/**
 * Where the account is signed in, and ending those sessions. Every
 * method authorizes itself, and ending a session is not for an admin
 * acting as the user: an impersonation reads the list and changes
 * nothing.
 *
 * Changing the password is not here. It goes through Better-Auth's own
 * endpoint from the browser, which limits attempts and replaces the
 * session's cookie; the password rule is held by the instance
 * (`request-rules.ts`), whichever path sets a password.
 */

import { createLogger } from "@intelligo-dev/core/logger";
import { getRequestHeaders } from "@intelligo-dev/core/request-context";

import { requireAuth } from "../helpers";
import { auth } from "../server";
import { ProfileServiceError, isProfileServiceError } from "./errors";

const log = createLogger("AccountSecurity");

/** One place the account is signed in. The session's token never leaves. */
export interface AccountSession {
  id: string;
  /** The session this was asked from. */
  current: boolean;
  createdAt: Date;
  lastActiveAt: Date;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

interface SessionRow {
  id: string;
  token: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  expiresAt: Date | string;
  ipAddress?: string | null;
  userAgent?: string | null;
  impersonatedBy?: string | null;
}

function providerError(what: string, error: unknown): ProfileServiceError {
  log.error(`${what} failed`, { error });
  return new ProfileServiceError("provider_error", `Failed to ${what}`, {
    cause: error,
  });
}

export function createAccountSecurityService() {
  async function caller() {
    try {
      const { user, session } = await requireAuth();
      return {
        user,
        session: session as { id: string; impersonatedBy?: string | null },
      };
    } catch (error) {
      if (isProfileServiceError(error)) throw error;
      throw new ProfileServiceError(
        "forbidden",
        error instanceof Error ? error.message : String(error),
        { cause: error }
      );
    }
  }

  /** The caller, refused when an admin is acting as them. */
  async function callerThemselves() {
    const found = await caller();
    if (found.session.impersonatedBy) {
      throw new ProfileServiceError(
        "forbidden",
        "An account's sessions are ended only by its owner."
      );
    }
    return found;
  }

  async function rows(): Promise<SessionRow[]> {
    const headers = await getRequestHeaders();
    try {
      return (await auth.api.listSessions({ headers })) as SessionRow[];
    } catch (error) {
      throw providerError("list sessions", error);
    }
  }

  /**
   * Where the account is signed in, this session first. A session an
   * admin opened as the user is not one of the user's and is left out.
   */
  async function listSessions(): Promise<AccountSession[]> {
    const { session } = await caller();
    return (await rows())
      .filter((row) => !row.impersonatedBy)
      .map((row) => ({
        id: row.id,
        current: row.id === session.id,
        createdAt: new Date(row.createdAt),
        lastActiveAt: new Date(row.updatedAt),
        expiresAt: new Date(row.expiresAt),
        ipAddress: row.ipAddress ?? null,
        userAgent: row.userAgent ?? null,
      }))
      .sort((a, b) => Number(b.current) - Number(a.current));
  }

  /**
   * Ends one of the account's other sessions. The id is looked up among
   * the caller's own, so an id from elsewhere ends nothing.
   */
  async function revokeSession(sessionId: string): Promise<void> {
    const { session } = await callerThemselves();
    if (sessionId === session.id) {
      throw new ProfileServiceError(
        "invalid_input",
        "This is the session you are using. Sign out to end it."
      );
    }
    const target = (await rows()).find((row) => row.id === sessionId);
    if (!target) {
      throw new ProfileServiceError(
        "session_not_found",
        "That session is not one of yours, or has already ended."
      );
    }
    const headers = await getRequestHeaders();
    try {
      await auth.api.revokeSession({ headers, body: { token: target.token } });
    } catch (error) {
      throw providerError("end the session", error);
    }
  }

  /** Ends every session of the account but the one it is called from. */
  async function revokeOtherSessions(): Promise<void> {
    await callerThemselves();
    const headers = await getRequestHeaders();
    try {
      await auth.api.revokeOtherSessions({ headers });
    } catch (error) {
      throw providerError("end the other sessions", error);
    }
  }

  /** Whether sign-in asks the caller for an authenticator's code. */
  async function twoFactorEnabled(): Promise<boolean> {
    const { user } = await caller();
    return Boolean(
      (user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled
    );
  }

  return {
    listSessions,
    revokeSession,
    revokeOtherSessions,
    twoFactorEnabled,
  };
}

export type AccountSecurityService = ReturnType<
  typeof createAccountSecurityService
>;
