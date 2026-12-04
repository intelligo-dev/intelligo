/**
 * Refusals: one status per code, one message key per situation.
 *
 * The transport never invents copy. It asks a translator for a key,
 * and the application binds that translator to its own message files
 * (`messages(request)` in the config). The English table below is the
 * default a deployment gets when it binds nothing.
 */

import type { ChatErrorBody, ChatErrorCode } from "./client";

export const CHAT_ERROR_STATUS: Readonly<Record<ChatErrorCode, number>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  QUOTA_EXCEEDED: 402,
  FEATURE_GATED: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  BILLING_NOT_CONFIGURED: 503,
  MODEL_UNAVAILABLE: 503,
  // The deployment's to lift, not the reader's to pay for.
  SPEND_CAP_REACHED: 503,
  // The default; a `ChatTurnRefusal` may name 400 or 403 instead.
  REFUSED: 422,
};

export type ChatTurnRefusalStatus = 400 | 403 | 422;

/**
 * Thrown from `resolveAgent` or `prepareMessages` to refuse a turn for a
 * reason of the product's own: a profile not yet filled in, a question
 * outside what the assistant answers, an agent the caller may not use.
 * The transport answers `REFUSED` with this message and `reasonCode`
 * instead of a 500, fires `onTurn.refuse` rather than `onTurn.fail`, and
 * starts no run. Tokens already reported with `turn.addUsage` are still
 * charged.
 *
 * `message` is shown to the reader as it is: write it in their language.
 */
export class ChatTurnRefusal extends Error {
  readonly reasonCode: string;
  readonly status: ChatTurnRefusalStatus;

  constructor(input: {
    /** A stable code of the product's own, for its client and its logs. */
    reasonCode: string;
    /** What the reader is told. */
    message: string;
    /** Default 422. */
    status?: ChatTurnRefusalStatus;
  }) {
    super(input.message);
    this.name = "ChatTurnRefusal";
    this.reasonCode = input.reasonCode;
    this.status = input.status ?? 422;
  }
}

const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 403, 422]);

/**
 * By name and shape, not `instanceof`: a bundler that loads this module
 * twice gives the product's throw and the transport's check two classes.
 */
export function isChatTurnRefusal(error: unknown): error is ChatTurnRefusal {
  if (!(error instanceof Error)) return false;
  const candidate = error as Partial<ChatTurnRefusal>;
  return (
    candidate.name === "ChatTurnRefusal" &&
    typeof candidate.reasonCode === "string" &&
    REFUSAL_STATUSES.has(candidate.status as number)
  );
}

/**
 * Every message the transport can answer with. One key per situation,
 * not per code: `BAD_REQUEST` has three.
 */
export type ChatMessageKey =
  | "invalidBody"
  | "messageTooLong"
  | "attachmentRejected"
  | "unauthorized"
  | "rateLimited"
  | "featureGated"
  | "notFound"
  | "quotaExceeded"
  | "billingNotConfigured"
  | "modelUnavailable"
  | "spendCapReached"
  | "workspaceBusy"
  | "internalError"
  | "streamError";

export type ChatMessageParams = Record<string, string | number>;

/** Resolves a message key in the caller's locale. */
export type ChatMessages = (
  key: ChatMessageKey,
  params?: ChatMessageParams
) => string;

const ENGLISH: Readonly<Record<ChatMessageKey, string>> = {
  invalidBody: "Invalid request body.",
  messageTooLong: "Message is too long (max {max} characters).",
  attachmentRejected: "That attachment type isn't accepted.",
  unauthorized: "Unauthorized.",
  rateLimited: "Rate limit exceeded. Try again in {seconds}s.",
  featureGated: "Chat isn't included in your current plan.",
  notFound: "That conversation no longer exists.",
  quotaExceeded: "Usage quota exceeded. Upgrade your plan or purchase credits.",
  billingNotConfigured: "Billing is not configured for this deployment.",
  modelUnavailable: "Chat is temporarily unavailable. Please try again later.",
  spendCapReached:
    "This app has reached its AI spending limit for now. Please try again later.",
  workspaceBusy: "The workspace is busy. Try again in a moment.",
  internalError: "Something went wrong.",
  streamError: "Something went wrong while generating a response.",
};

/** The default translator: English, with `{param}` interpolation. */
export const DEFAULT_CHAT_MESSAGES: ChatMessages = (key, params = {}) =>
  ENGLISH[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );

/** A JSON refusal with the status its code fixes. */
export function refuse(
  code: ChatErrorCode,
  error: string,
  extra: Partial<Omit<ChatErrorBody, "error" | "code">> = {},
  headers: Record<string, string> = {},
  status: number = CHAT_ERROR_STATUS[code]
): Response {
  const body: ChatErrorBody = { error, code, ...extra };
  return Response.json(body, { status, headers });
}
