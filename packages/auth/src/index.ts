/**
 * Server-side auth. Client components use `@intelligo-dev/auth/client`.
 */

export { auth, configureAuth } from "./server";
export type { AuthExtension, ConfiguredAuth } from "./server";
export { passwordProblem, type PasswordRule } from "./request-rules";
export {
  getAuthSession,
  requireAuth,
  getWorkspaceContext,
  getWorkspaceContextById,
  requireWorkspace,
  requireRole,
  requirePlatformAdmin,
} from "./helpers";
export {
  AuthGuardError,
  isAuthGuardError,
  type AuthGuardErrorCode,
} from "./guard-error";
export { ensureUserWorkspace } from "./workspace-init";
export {
  SECURITY_EVENT,
  emitSecurityEvent,
  setSecurityEventHandler,
  type SecurityEvent,
  type SecurityEventHandler,
} from "./security-events";
export {
  setWorkspaceCreatedHandler,
  clearWorkspaceCreatedHandler,
  setWorkspaceCreatedDelivery,
  runWorkspaceCreated,
  setPersonalWorkspaceName,
  clearPersonalWorkspaceName,
  type PersonalWorkspaceNamer,
  type WorkspaceCreatedDelivery,
} from "./workspace-bootstrap";
export {
  DEFAULT_WORKSPACE_CEILING,
  setWorkspaceCeiling,
  getWorkspaceCeiling,
  clearWorkspaceCeiling,
} from "./workspace-ceiling";
export type {
  WorkspaceCreated,
  WorkspaceCreatedHandler,
} from "./workspace-bootstrap";
export type { WorkspaceRole } from "./helpers";
export { PLATFORM_ADMIN_ROLE } from "./roles";
export {
  listOAuthProviders,
  registerOAuthProfileMapper,
  type OAuthMappedUser,
  type OAuthProfile,
  type OAuthProfileMapper,
} from "./oauth-providers";
export {
  impersonateUser,
  isImpersonating,
  stopImpersonating,
  type ImpersonatedSession,
} from "./impersonation";

export type { Session, User } from "better-auth/types";

export {
  orgApi,
  type OrgApi,
  type OrgEndpointOptions,
  type OrgRole,
  type OrgListItem,
  type OrgInvitation,
  type OrgMember,
} from "./org-api";

export {
  createTeamService,
  memberProductFields,
  type TeamService,
  type TeamServicePorts,
} from "./team/service";
export {
  TeamServiceError,
  isTeamServiceError,
  type TeamServiceErrorCode,
  type TeamServiceErrorMeta,
} from "./team/errors";
export {
  inviteMemberSchema,
  updateRoleSchema,
  type InviteMemberInput,
  type UpdateRoleInput,
} from "./team/schemas";

export {
  createWorkspaceService,
  type WorkspaceService,
  type WorkspaceServicePorts,
  type WorkspaceRecord,
} from "./workspace/service";
export {
  WorkspaceServiceError,
  isWorkspaceServiceError,
  type WorkspaceServiceErrorCode,
  type WorkspaceServiceErrorMeta,
} from "./workspace/errors";
export {
  createWorkspaceSchema,
  updateWorkspaceSchema,
  type CreateWorkspaceInput,
  type UpdateWorkspaceInput,
} from "./workspace/schemas";

export type {
  BeforeDeleteWorkspace,
  WorkspaceDeletionSettle,
} from "./workspace/delete";
export {
  accountDeletionGraceMs,
  DEFAULT_ACCOUNT_DELETION_GRACE_DAYS,
  getPendingDeletion,
  purgeDeletedAccounts,
  restoreAccount,
  type PendingDeletion,
  type PurgeDeletedAccountsOptions,
} from "./account-deletion";
export { pruneExpiredAuthRows } from "./prune";

export {
  createProfileService,
  type ProfileService,
  type ProfileServicePorts,
  type ProfileRecord,
} from "./profile/service";
export {
  ProfileServiceError,
  isProfileServiceError,
  type ProfileServiceErrorCode,
  type ProfileServiceErrorMeta,
} from "./profile/errors";
export {
  updateProfileSchema,
  preferredLanguageSchema,
  type UpdateProfileInput,
} from "./profile/schemas";
export {
  createAccountSecurityService,
  type AccountSecurityService,
  type AccountSession,
} from "./profile/security";

export {
  createOnboardingService,
  type OnboardingService,
  type OnboardingState,
} from "./onboarding/service";
export {
  OnboardingServiceError,
  isOnboardingServiceError,
  type OnboardingServiceErrorCode,
} from "./onboarding/errors";
export { setStepSchema, type SetStepInput } from "./onboarding/schemas";

export {
  SERVICE_ONLY_ADMIN_PATHS,
  SERVICE_ONLY_ORGANIZATION_PATHS,
  workspaceNameProblem,
} from "./request-hardening";
