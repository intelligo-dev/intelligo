/**
 * Thrown for every failure the team service recognizes. Shaping it for a UI
 * (a `{ success, error }` envelope, i18n, revalidation) is the transport's job.
 */

/**
 * - `member_limit_reached` — the workspace's plan-defined member cap
 *   would be exceeded by this invite (see `TeamServicePorts.checkMemberLimit`).
 * - `invitation_not_found` — the invitation id is not (or is no longer)
 *   in the caller's own pending list.
 * - `sole_owner` — the caller is the only owner and cannot leave the
 *   workspace without transferring ownership first.
 * - `forbidden` — the caller is unauthenticated, has no active
 *   workspace, or lacks the required workspace role.
 * - `invalid_input` — schema validation failed.
 * - `accept_verification_failed` — Better-Auth's accept-invitation call
 *   returned without the caller actually becoming a member (defence in
 *   depth against a stolen invitation id — see `acceptInvitation`).
 * - `email_not_verified` — the caller's address is not verified, and an
 *   invitation is shown and answered only by the verified owner of the
 *   address it was sent to.
 * - `rate_limited` — the caller has sent as many invitations as the
 *   `checkInvitationRate` port allows for now.
 * - `provider_error` — the underlying Better-Auth org-plugin call
 *   itself failed (network, upstream API error, etc.).
 * - `last_workspace` — leaving would leave the caller with no workspace,
 *   which the next page replaces with a new personal one.
 * - `already_invited` — the address already has a pending invitation to
 *   this workspace.
 * - `already_member` — the address already belongs to this workspace.
 */
export type TeamServiceErrorCode =
  | "member_limit_reached"
  | "already_invited"
  | "already_member"
  | "last_workspace"
  | "invitation_not_found"
  | "sole_owner"
  | "forbidden"
  | "invalid_input"
  | "accept_verification_failed"
  | "email_not_verified"
  | "rate_limited"
  | "provider_error";

export interface TeamServiceErrorMeta {
  /** e.g. the plan's member limit, for `member_limit_reached`. */
  limit?: number;
  [key: string]: unknown;
}

export class TeamServiceError extends Error {
  readonly code: TeamServiceErrorCode;
  readonly meta?: TeamServiceErrorMeta;

  constructor(
    code: TeamServiceErrorCode,
    message: string,
    options?: { meta?: TeamServiceErrorMeta; cause?: unknown }
  ) {
    super(message);
    this.name = "TeamServiceError";
    this.code = code;
    this.meta = options?.meta;
    if (options?.cause !== undefined) {
      // The ES2020 target predates the `cause` constructor option.
      (this as { cause?: unknown }).cause = options.cause;
    }

    // Extending built-ins loses `instanceof` on some transpilation targets.
    Object.setPrototypeOf(this, TeamServiceError.prototype);
  }
}

export function isTeamServiceError(error: unknown): error is TeamServiceError {
  return error instanceof TeamServiceError;
}

/**
 * Better-Auth's code for someone asking for, or answering, an
 * invitation before their address is verified: an invitation is sent to
 * an address, and only its owner may see it.
 */
const UNVERIFIED_FOR_INVITATION = "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION";

/** Better-Auth's codes for an invitation that is refused as a duplicate. */
const DUPLICATE_INVITE: Record<string, TeamServiceErrorCode> = {
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "already_invited",
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "already_member",
};

/**
 * What a failed organization-plugin call is to the service's caller. An
 * invite refused because the address is already invited or already a
 * member is named so, from the code the plugin's own error carries:
 * neither is the provider failing. Anything else is `provider_error`.
 */
export function orgApiError(context: string, error: unknown): TeamServiceError {
  const code = (error as { body?: { code?: unknown } } | undefined)?.body?.code;
  if (code === UNVERIFIED_FOR_INVITATION) {
    return new TeamServiceError(
      "email_not_verified",
      "The address has to be verified before its invitations can be seen or answered.",
      { cause: error }
    );
  }
  const duplicate =
    typeof code === "string" ? DUPLICATE_INVITE[code] : undefined;
  if (duplicate) {
    return new TeamServiceError(
      duplicate,
      duplicate === "already_invited"
        ? "This address already has a pending invitation to the workspace."
        : "This address already belongs to the workspace.",
      { cause: error }
    );
  }
  return new TeamServiceError(
    "provider_error",
    `Better-Auth organization API call failed (${context})`,
    { cause: error }
  );
}
