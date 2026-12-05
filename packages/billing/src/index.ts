/**
 * @intelligo-dev/billing: Stripe client, plan configuration, webhook
 * handlers, quota and credit engines, and billing utilities.
 */

export { getStripe } from "./stripe";
export {
  createStripeWebhookHandler,
  dispatchStripeEvent,
} from "./webhook-route";
export type { StripeWebhookOptions } from "./webhook-route";
export { definePlans, forPlans, getPlanBySlug, isUnlimited } from "./plans";
export type { PlanSlug, PlanSlugOf, PlanConfig, PlanLimits } from "./plans";

// Plan registry. The full surface — every register*/clear* pair, the
// trial and rate-limit maps — is `@intelligo-dev/billing/plan-registry`;
// `/plans` and `/payment` are the other two subpaths that import
// neither Stripe nor server-only.
export {
  registerProductPlans,
  registerUpgradeMessages,
  clearUpgradeMessages,
  registerActionLabels,
  clearActionLabels,
  getRegisteredProductSlugs,
  BillingNotConfiguredError,
} from "./plan-registry";
export {
  handleCheckoutCompleted,
  handleInvoicePaid,
  handleInvoicePaymentFailed,
  handleSubscriptionUpdated,
  handleSubscriptionDeleted,
} from "./webhook-handlers";

// Billing query helpers
export {
  getWorkspaceSubscription,
  getWorkspaceCreditBalance,
  getWorkspaceBilling,
  getWorkspacePlanSlug,
  ensureFreeSubscription,
  getOrCreateStripeCustomer,
  checkPlanLimit,
  getWorkspacePlanLimits,
  PlanLimitsError,
  isPlanLimitsError,
} from "./queries";
export type { QueryPlanLimits } from "./queries";

// Billing settings (FX rate + margin, cached 60s)
export {
  getBillingSettings,
  invalidateBillingSettingsCache,
  ensureBillingSettingsRow,
} from "./billing-settings";
export type { ResolvedBillingSettings } from "./billing-settings";

// The plans table, written from the registered catalogue
export { ensurePlanRows } from "./plan-rows";

// The execution boundary bound to the quota engine
export { billingExecutionPorts, createBillingExecutions } from "./executions";

// Fixed charges given back or credit given away
export { creditWorkspace, refundCharge } from "./credit-adjustments";
export type { CreditOptions, CreditResult } from "./credit-adjustments";
export { ChargeError } from "./charge-error";
export type { ChargeErrorCode } from "./charge-error";

// A plan as a product decision (a reward, a grant), not a payment
export { grantPlan, processExpiredPlanGrants } from "./plan-grant";
export type { GrantPlanInput, GrantPlanResult } from "./plan-grant";

// Quota enforcement engine
export {
  checkQuota,
  estimateQuota,
  estimateQuotaForModels,
  reserveQuota,
  extendReservation,
  recordTokenUsage,
  recordFixedCharge,
  resetMonthlyQuota,
  getUsageSummary,
  getQuotaThresholds,
  cleanupExpiredReservations,
  releaseReservation,
  renewReservation,
  findSettlementByRequestId,
  RESERVATION_TTL_MS,
} from "./quota";
export type {
  QuotaCheckResult,
  QuotaRefusalCode,
  QuotaEstimate,
  QuotaAdmission,
  HoldExtensionResult,
  RecordUsageParams,
  SettlementOutcome,
  UsageSummary,
} from "./quota";

// The deployment's spend cap, across every workspace
export { registerSpendCap, clearSpendCap, getSpendSummary } from "./spend-cap";
export { setWorkspaceLockTimeout } from "./workspace-lock";
export type { SpendCap, SpendSummary } from "./spend-cap";

// Trial credits
export {
  provisionTrialCredits,
  getTrialStatus,
  deductTrialCredits,
  convertTrialToPaid,
  checkTrialAbuse,
  hasActiveTrial,
  processTrialExpirations,
  getTrialConfig,
  NO_TRIAL,
} from "./trial";
export type { TrialStatus, TrialConfig } from "./trial";

// Notification triggers
export { checkNotificationTriggers } from "./notifications";
export type { QuotaNotification } from "./notifications";

// Rate limiting
export {
  checkRateLimit,
  cleanupRateLimitEntries,
  DEFAULT_REQUESTS_PER_MINUTE,
} from "./rate-limit";
export type { RateLimitOptions, RateLimitResult } from "./rate-limit";

// Billing email triggers
export {
  handleSubscriptionConfirmedEmail,
  handlePaymentFailedEmail,
} from "./email-triggers";

// Feature checking
export {
  hasFeature,
  requireFeature,
  checkTeamMemberLimit,
  getWorkspacePlan,
  invalidateFeatureCache,
} from "./features";
export type { FeatureKey } from "./features";

// Feature-based quota enforcement, keyed by the product's own actions
export {
  checkFeatureQuota,
  consumeFeatureQuota,
  recordFeatureUsage,
  getUserQuotaStats,
} from "./feature-quota";
export type { QuotaAction, FeatureQuotaResult } from "./feature-quota";

// Payment providers — the contract, the registry, and the mock
export {
  getPaymentProvider,
  getPaymentProviderFor,
  currentPaymentMode,
  mockCompletePayment,
  getMockPayment,
} from "./payment";
export type {
  PaymentProvider,
  PaymentStatus,
  CreatePaymentResult,
  PaymentCheckResult,
} from "./payment";

// Invoices from a registered payment provider, recorded and granted on
// the server
export {
  openLocalInvoice,
  settleLocalInvoice,
  settlePendingLocalInvoices,
} from "./local-payments";
export type {
  LocalPaymentGrant,
  LocalPaymentOffer,
  LocalPaymentStatus,
  OpenLocalInvoiceInput,
  SettleLocalInvoiceInput,
  SettlePendingLocalInvoicesInput,
  SettlePendingLocalInvoicesResult,
} from "./local-payments";

// Checkout & billing overview service. Transports call
// requireWorkspace/requireRole first and pass resolved ids/role in.
export {
  BillingServiceError,
  isBillingServiceError,
  createSubscriptionCheckout,
  createCreditCheckout,
  creditBundleOffer,
  createBillingPortal,
  cancelWorkspaceSubscription,
  beginWorkspaceSubscriptionCancellation,
  getCheckoutSession,
  creditBundleSchema,
} from "./checkout";
export { getBillingOverview } from "./billing-overview";
export type {
  BillingServiceErrorCode,
  CheckoutSessionResult,
  CreateSubscriptionCheckoutInput,
  CreditBundle,
  CreateCreditCheckoutInput,
  CreateBillingPortalInput,
  CheckoutSessionStatus,
  CheckoutSessionSummary,
  GetCheckoutSessionInput,
} from "./checkout";
export type {
  BillingRole,
  BillingOverviewMember,
  BillingOverviewAdmin,
  BillingOverviewOwner,
  BillingOverview,
  GetBillingOverviewInput,
} from "./billing-overview";

// Changing the billing settings after first boot, the rate-limit bucket
// a caller gets by default, and the UTC billing period
export {
  updateBillingSettings,
  BillingSettingsError,
} from "./billing-settings";
export type {
  BillingSettingsUpdate,
  BillingSettingsErrorCode,
} from "./billing-settings";
export { DEFAULT_RATE_LIMIT_ENDPOINT } from "./rate-limit";
export {
  getCurrentPeriodStart,
  getCurrentPeriodEnd,
  getCurrentPeriodKey,
} from "./quota-usage";

// Entitlement by subscription status, the typed feature refusal, the
// trial's plan, the delayed-payment webhook handlers and the
// version-tolerant Stripe readers they share.
export { subscriptionEntitles } from "./queries";
export {
  FeatureNotAvailableError,
  isFeatureNotAvailableError,
} from "./features";
export { getTrialPlanSlug, DEFAULT_TRIAL_PLAN_SLUG } from "./plan-registry";
export {
  handleCheckoutAsyncPaymentSucceeded,
  handleCheckoutAsyncPaymentFailed,
  subscriptionPeriod,
  invoiceSubscriptionId,
  planIdForPrice,
} from "./webhook-handlers";
export { toStripeLocale } from "./stripe";
