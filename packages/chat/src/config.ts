/**
 * What an application tells the chat transport. Two things are required,
 * the execution boundary and a way to run the model; everything else has a
 * default that gives a clean install a working chat with no API keys.
 * Optional seams close over the caller's tenancy, so the model is never told
 * which workspace it is in. `streamTurn` replaces the model call and nothing
 * else: auth, rate limit, gate, admission, persistence and settlement stay
 * the transport's.
 */

import type {
  LanguageModel,
  StopCondition,
  ToolSet,
  UIMessage,
  UIMessageChunk,
  UIMessageStreamWriter,
} from "ai";
import type { streamText } from "ai";

/** The provider-specific options `streamText` accepts (`ai` does not export the type). */
export type ProviderOptions = NonNullable<
  Parameters<typeof streamText>[0]["providerOptions"]
>;

import type { Conversation } from "@intelligo-dev/core/conversations";
import type { Executions } from "@intelligo-dev/executions";

import type { ChatAttachmentPolicy } from "./body";
import type { ChatErrorCode, ChatModelOption } from "./client";
import type { ChatMessages } from "./errors";
import type { ChatGenerationOptions } from "./generation";
import type { NumberVocabulary } from "./numbers";
import type { ChatDataChunk, ChatUIMessage } from "./parts";
import type { TokenUsage } from "./usage";
import type { ConversationWindowOptions } from "./windowing";

export type { ChatAttachmentPolicy } from "./body";
export type { ChatMessages, ChatMessageKey, ChatMessageParams } from "./errors";
export type { ChatGenerationOptions } from "./generation";

/** The resolved caller. Every read and write is scoped to this pair. */
export interface ChatActor {
  workspaceId: string;
  userId: string;
}

/** What is known about a turn before the agent is resolved. */
export interface ChatTurnContext extends ChatActor {
  request: Request;
  conversationId: string;
  /**
   * Fields the client transport sent beyond the AI SDK's own — an
   * `agentId`, a `modelId`. Opaque to the transport; `resolveAgent`
   * reads them. `modelId` is also read by the default resolution when
   * `models` is configured.
   */
  body: Record<string, unknown>;
  /** The existing row, or null on a conversation's first turn. */
  conversation: Conversation | null;
  trigger: "submit-message" | "regenerate-message" | undefined;
  /**
   * Write a part to the client mid-turn — a status line, a task plan,
   * a document streaming into the canvas (`createArtifactWriter`). A
   * no-op before the stream opens and after it closes, so a tool bound
   * through `agent.tools` may hold on to it.
   */
  write: (chunk: ChatDataChunk) => void;
  /**
   * Merge a patch into the conversation's `metadata` — a runtime's
   * session id, a summary of pruned history. Shallow: top-level keys
   * are replaced, other keys kept. Rejects before the row exists.
   */
  updateMetadata: (patch: Record<string, unknown>) => Promise<void>;
  /**
   * Scratch space living for one turn, shared by every seam that
   * receives the turn — `resolveAgent`, `prepareMessages`, tools,
   * `streamTurn`, `persist`, the `onTurn` events. One `Map` per request,
   * created before `resolveAgent` runs and dropped with the request:
   * what one seam computes (a profile read, a retrieval result) another
   * reads without a second query. Nothing in it is persisted.
   */
  state: Map<string, unknown>;
  /**
   * Add the tokens a tool spent on its own model call — a search that
   * asks a model, a sub-agent, an embedding — to what this turn settles.
   *
   * Without `model`, or with the turn's own model, the tokens are summed
   * into the turn's execution and priced as its model. With another
   * model they are that model's usage: summed per model (and
   * `capability`), each total is recorded as its own execution — same
   * workspace, user and conversation, `parentExecutionId` in its
   * metadata — when the turn settles, or when it fails, since the
   * tokens were spent either way. `capability` defaults to
   * `"chat.embedding"` for a model registered with `kind: "embedding"`
   * and to the turn's capability otherwise.
   *
   * Throws `UnknownModelError` at the call when `model` has no
   * registered price, rather than bill the tokens at another model's.
   * Usage added after the turn settles is not charged.
   */
  addUsage: (usage: TokenUsage, options?: ChatUsageOptions) => void;
  /**
   * The execution this turn is billed as, and the request id it shares
   * with its reservation and its usage record. Set once the turn is
   * admitted: undefined in `resolveAgent` and `prepareMessages`, set in
   * tools, `streamTurn`, `persist` and the events that follow. What a
   * trace or a product's own record carries to be joined to the charge.
   */
  executionId?: string;
  requestId?: string;
  /**
   * Set by a bound runtime (`streamTurn`) to the registered model that
   * answered, when it switched from the turn's own to one of the agent's
   * `fallbackModelIds`. The turn is then settled at that model's price
   * and stored and reported as answered by it. A model the agent did
   * not name is ignored with a warning, since nothing was held for it,
   * and the turn settles as the model it began on.
   */
  answeredBy?: string;
}

/** Where `turn.addUsage` bills the tokens it is handed. */
export interface ChatUsageOptions {
  /** The registered model the tokens were spent on. Default: the turn's. */
  model?: string;
  /** Capability recorded on that model's execution. See `addUsage`. */
  capability?: string;
}

/** The agent this turn runs as. */
export interface ResolvedAgent {
  /** Stored on the conversation row when the transport creates it. */
  id: string;
  systemPrompt: string;
  tools?: ToolSet;
  /** Names the model may call this turn; every tool when omitted. */
  activeTools?: string[];
  /**
   * Added after `stepCountIs(maxSteps)`, e.g. `hasToolCall("askUser")`.
   *
   * Consulted only on a turn that has tools: the SDK stops a run on
   * this condition "when there are tool results in the last step", and
   * a turn with no tools never has any, so it is a single step either
   * way. The step cap itself is not removable — an uncapped step count
   * is an uncapped bill.
   */
  stopWhen?: StopCondition<ToolSet> | StopCondition<ToolSet>[];
  /** Overrides the request's and the config's model. Must be a registered model id. */
  modelId?: string;
  /**
   * Other registered models a bound runtime (`streamTurn`) may answer
   * this turn with: the ones it switches to when the first fails.
   * Admission holds for the dearest of these and the turn's own model,
   * so the hold covers whichever answers; the runtime names the one
   * that did with `turn.answeredBy`. The transport retries nothing
   * itself.
   */
  fallbackModelIds?: string[];
  maxSteps?: number;
  /** Overrides the config's; `null` disables the gate for this agent. */
  featureKey?: string | null;
  capability?: string;
  /**
   * Passed to `streamText` as-is — the provider's own knobs, e.g.
   * `{ google: { thinkingConfig: { includeThoughts: true } } }`. With
   * `reasoning: true` this is what makes a model's thoughts reach the
   * transcript at all; the transport never names a provider. Models
   * that decide their own thinking refuse a fixed budget and may return
   * empty reasoning unless asked for a summary: the provider's docs say
   * which. Reasoning tokens settle as output tokens.
   */
  providerOptions?: ProviderOptions;
  /**
   * How the model samples this turn — temperature, a token ceiling, a
   * tool choice, a seed. An allowlist of the `streamText` options that
   * do not touch settlement; see `ChatGenerationOptions` for what the
   * transport keeps and why.
   */
  generation?: ChatGenerationOptions;
}

/**
 * The one-agent shorthand, derived from `ResolvedAgent` so the two
 * cannot drift: everything a `resolveAgent` function can return is
 * settable here too, and the three fields below are the only ones that
 * differ — an id and a prompt because the transport has defaults for
 * them, and tools because the shorthand may close over the turn.
 */
export interface ChatAgentConfig extends Omit<
  ResolvedAgent,
  "id" | "systemPrompt" | "tools"
> {
  /** Default `"assistant"`. */
  id?: string;
  systemPrompt?: string;
  tools?: ToolSet | ((turn: ChatTurnContext) => ToolSet | Promise<ToolSet>);
}

/** A turn with its agent resolved — what the hooks below receive. */
export interface ChatTurn extends ChatTurnContext {
  agent: ResolvedAgent;
  /** The persisted history, read lazily: not every `prepareMessages` needs it. */
  history: () => Promise<UIMessage[]>;
}

/** What the model is shown. */
export interface PreparedTurn {
  messages: UIMessage[];
  /** Replaces the agent's system prompt when set — a summary prefix, injected context. */
  system?: string;
}

/**
 * A turn produced by something other than `streamText`.
 *
 * `stream` carries the AI SDK's UI message chunks. The transport writes
 * `start` and `finish` itself and drops any the stream emits, so a
 * runtime whose adapter already frames the message needs no stripping.
 * `usage` settles the execution: it resolves once the run is over,
 * with the whole run's tokens. On a client abort the transport settles
 * with whatever `usage` resolves to; reject it and the turn is failed.
 *
 * The `prepared` messages a `StreamTurn` receives are what a model is
 * shown: in stored attachment mode a file part carries a short-lived
 * signed URL and a document's extracted text follows it as a text part.
 * The persisted transcript keeps the app URL.
 */
export interface TurnStream {
  stream: ReadableStream<UIMessageChunk>;
  usage: Promise<
    TokenUsage & {
      modelId?: string;
      finishReason?: string;
    }
  >;
}

export type StreamTurn = (
  turn: ChatTurn,
  prepared: PreparedTurn,
  context: {
    modelId: string;
    abortSignal: AbortSignal;
    writer: UIMessageStreamWriter<ChatUIMessage>;
    /**
     * `config.reasoning` and `config.sources`. The transport drops the
     * returned stream's reasoning and source parts when they are false;
     * a runtime can also skip producing them.
     */
    reasoning: boolean;
    sources: boolean;
  }
) => TurnStream | Promise<TurnStream>;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds?: number;
  limit?: number;
  remaining?: number;
  resetAt?: Date;
}

export interface ChatTurnEvents {
  /** The execution is open and the model is about to run. */
  start?: (event: {
    turn: ChatTurn;
    executionId: string;
    requestId: string;
    modelId: string;
  }) => void | Promise<void>;
  /**
   * One model call of the turn finished: a tool loop reports each of
   * its steps as it ends, a plain reply its one. `toolNames` are the
   * tools the step called, `durationMs` the time from the call's start
   * to its finish, tool execution included. Not fired for a turn a
   * `streamTurn` binding runs, which keeps its own steps.
   */
  step?: (event: {
    turn: ChatTurn;
    executionId: string;
    /** 0 for the first step. */
    index: number;
    usage: TokenUsage;
    finishReason?: string;
    toolNames: string[];
    durationMs: number;
  }) => void | Promise<void>;
  /** The run settled — after a normal finish, or after the client aborted. */
  complete?: (event: {
    turn: ChatTurn;
    executionId: string;
    modelId: string;
    usage: TokenUsage;
    aborted: boolean;
    /** How many model calls the turn finished; absent under `streamTurn`. */
    steps?: number;
    finishReason?: string;
    rawFinishReason?: string;
    providerMetadata?: unknown;
    warnings?: unknown[];
    /**
     * Set when the transport ended the tool loop before the model did:
     * `hold_refused`, the next step's hold was refused (`holdRefusal`
     * says why, with the port's code), so the turn settled the steps it
     * took.
     */
    stopReason?: "hold_refused";
    holdRefusal?: { code?: string; reason?: string };
  }) => void | Promise<void>;
  /** Something threw. `phase` says where; the turn may or may not have an agent yet. */
  fail?: (event: {
    turn: ChatTurnContext;
    error: unknown;
    phase: "stream" | "settlement" | "persistence" | "title" | "unhandled";
  }) => void | Promise<void>;
  /** The transport answered with a refusal rather than a stream. */
  refuse?: (event: {
    actor: ChatActor | null;
    conversationId: string | null;
    code: ChatErrorCode;
    status: number;
    reasonCode?: string;
  }) => void | Promise<void>;
  /**
   * The user answered a tool's approval request. Fired once per
   * response, from the continuation turn that carries it — the audit
   * trail a product needs for a gated action.
   */
  approval?: (event: {
    turn: ChatTurnContext;
    toolName: string;
    toolCallId: string;
    approvalId: string;
    approved: boolean;
    reason?: string;
  }) => void | Promise<void>;
  /**
   * The reader voted on a reply, or cleared a vote. What produced the
   * reply is read from the stored message, never taken from the client:
   * the conversation's agent, the model the reply ran on (the
   * conversation's, for a reply stored before 1.3) and its run. Each is
   * left out when it is not known.
   */
  feedback?: (event: {
    actor: ChatActor;
    conversationId: string;
    messageId: string;
    vote: "up" | "down" | null;
    /** What the reader said about the vote, when the page asked. */
    reason?: string;
    agentId?: string;
    modelId?: string;
    executionId?: string;
  }) => void | Promise<void>;
}

export interface ChatModelsConfig {
  /**
   * Models the request may ask for by `modelId`. A list, or a function
   * of the caller for a list that depends on the plan. A request naming
   * a model outside it, or one whose `featureKey` the workspace lacks,
   * is refused as `FEATURE_GATED` with reason `model_not_allowed`.
   */
  options:
    | ChatModelOption[]
    | ((actor: ChatActor) => ChatModelOption[] | Promise<ChatModelOption[]>);
}

export interface ChatNumberCheck {
  /** The note under a reply holding numbers nothing sourced, in the reader's language. */
  note: (numbers: string[], turn: ChatTurn) => string;
  /**
   * The languages replies are written in: their scale words, unit
   * words and how they say a year or a date. Default English;
   * `MONGOLIAN_NUMBERS` ships too.
   */
  vocabularies?: NumberVocabulary[];
  /** Called with the unsourced numbers, before the note is written — a log line, a metric. */
  onUnknown?: (numbers: string[], turn: ChatTurn) => void | Promise<void>;
}

export interface ChatServerConfig {
  /** The execution boundary, with its ports bound by the composition root. */
  executions: Executions;
  model: {
    /** Must be registered in `@intelligo-dev/executions/pricing`. */
    defaultId: string;
    /**
     * Turns a model id into a model for `streamText`. Required unless
     * `streamTurn` is set, and unused when it is.
     */
    resolve?: (
      modelId: string,
      turn: ChatTurnContext
    ) => LanguageModel | Promise<LanguageModel>;
  };
  /**
   * Runs the turn instead of `streamText` — a Mastra agent, an eve
   * session, a workflow. Everything around the model call stays the
   * transport's. See `TurnStream`.
   */
  streamTurn?: StreamTurn;
  /**
   * Checks every number in a reply against what the model was shown —
   * the system prompt, the reader's words, the tool outputs on record —
   * and puts `note` under a reply that holds any other, in the same
   * message. For products whose figures must come from tools: prices,
   * salaries, scores. Runs on `streamText` and `streamTurn` replies
   * alike. Off when unset.
   */
  numberCheck?: ChatNumberCheck;

  /** Runs first on every request — the place to call `composeIntelligo()`. */
  onRequest?: () => void | Promise<void>;
  /** Plan feature key gating the surface. `null` disables the gate. Default `"chat"`. */
  featureKey?: string | null;
  /** Capability recorded on each execution. Default `"chat.message"`. */
  capability?: string;
  /** Longest user message accepted, in characters. Default 8000. */
  maxMessageLength?: number;
  /**
   * Largest request body read, in bytes; a larger one is refused before
   * it is parsed. Default 8 MiB for the transcript, plus room for four
   * files at the policy's `maxBytes` when attachments travel inline.
   */
  maxBodyBytes?: number;
  /** Model steps one turn may take (a tool call and the reply using it are two). Default 5. */
  maxSteps?: number;

  /**
   * The one-agent shorthand. Ignored when `resolveAgent` is set.
   * `tools` may close over the turn's tenancy.
   */
  agent?: ChatAgentConfig;
  /**
   * Which agent runs this turn — from the body, the row, a table. The
   * default resolves `agent`, keeping the id the conversation was
   * created with.
   */
  resolveAgent?: (
    turn: ChatTurnContext
  ) => ResolvedAgent | Promise<ResolvedAgent>;
  /** The models a request may pick from. Unset: every request runs the default. */
  models?: ChatModelsConfig;
  /**
   * What the model is shown. The default windows the incoming
   * transcript by `windowing`. An application that prunes, summarises
   * or injects context binds its own; `turn.history()` reads the
   * persisted messages when the client's copy is not to be trusted.
   */
  prepareMessages?: (
    turn: ChatTurn,
    incoming: UIMessage[]
  ) => PreparedTurn | Promise<PreparedTurn>;
  /** Default `{ maxMessages: 40 }`; `false` shows the model everything. */
  windowing?: ConversationWindowOptions | false;
  /** File parts the transport accepts. Default `false`: any file part is a 400. */
  attachments?: ChatAttachmentPolicy | false;
  /**
   * Stream the model's reasoning parts to the client, from `streamText`
   * and from a `streamTurn` runtime alike. Default false.
   */
  reasoning?: boolean;
  /**
   * Stream the model's source parts (citations) to the client, from
   * `streamText` and from a `streamTurn` runtime alike. Default false.
   */
  sources?: boolean;
  /**
   * Attach `{ modelId, usage, finishedAt }` to the assistant message as
   * its metadata when the turn finishes, with `stopReason` when the
   * transport ended the tool loop early. Default true.
   */
  messageMetadata?: boolean;
  /**
   * Answer cross-origin requests from these origins — an embedded
   * widget on another site. Unset: no CORS headers, same-origin only.
   */
  cors?: { origins: readonly string[] };

  /**
   * Titles a conversation from its first user message when the row is
   * created. Sync: stored on create. Async: the row is created untitled,
   * renamed when the promise resolves, and the client is sent a
   * transient `data-chat-title` part. Default: first line, truncated.
   */
  deriveTitle?: (
    firstUserText: string,
    turn: ChatTurnContext
  ) => string | null | Promise<string | null>;
  /**
   * Where the turn's messages go. Default: the user message that
   * opened the turn and the assistant reply, upserted through core.
   * `false` persists nothing.
   */
  persist?:
    | false
    | ((
        turn: ChatTurn,
        result: {
          userMessage: UIMessage | null;
          responseMessage: UIMessage;
          isContinuation: boolean;
        }
      ) => Promise<void>);
  /** Adjusts what settlement records — a floor for providers that report nothing. */
  normalizeUsage?: (usage: TokenUsage) => TokenUsage;
  /** Merged into the execution's metadata on begin and complete. */
  metadata?: (turn: ChatTurn) => Record<string, unknown>;
  onTurn?: ChatTurnEvents;

  /** Localised refusal copy. Default: English. */
  messages?: (request: Request) => ChatMessages | Promise<ChatMessages>;
  /** Default: `requireWorkspace()`. Throw to answer 401. */
  authenticate?: (request: Request) => Promise<ChatActor>;
  /** Default: the workspace plan's per-minute limit. `false` disables. */
  rateLimit?: false | ((actor: ChatActor) => Promise<RateLimitDecision>);
}
