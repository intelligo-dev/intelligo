/**
 * What a tool's card and a data part's renderer are handed, and what a
 * `TOOL_RENDERERS` entry may say. The seam `lib/chat-renderers.tsx`
 * holds the two maps a product fills in; these are the shapes its
 * entries and its own cards are written against.
 *
 * Structural, on purpose: a product package's card compiles against
 * these props rather than against the AI SDK's types.
 */

import type { ComponentType } from "react";
import type { FileUIPart } from "ai";

import type {
  AgentActivitySearch,
  AgentActivityTool,
} from "@showcase/components/ui/ai-agent-activity";
import type { SourceItem } from "@showcase/lib/message-parts";

/**
 * Mirrors the AI SDK's `ToolUIPart`/`DynamicToolUIPart` state union
 * structurally rather than importing it, so a product package does
 * not pin itself to the SDK's exact tool generics. The three
 * `approval-*`/`output-denied` states only appear for tools using the
 * SDK's human-in-the-loop approval flow — a plain tool never produces
 * them.
 */
export type ToolPartState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-error"
  | "output-denied";

/** What opens in the canvas. */
export type CanvasRef = {
  /** Stable across streamed updates — the artifact part's id or the document id. */
  id: string;
  kind: string;
  title: string;
  documentId?: string;
  /** Content already in hand, so the panel can open without a fetch. */
  content?: string;
  status?: "streaming" | "ready" | "error";
};

/** What a renderer can do back to the conversation. */
export interface ToolRendererActions {
  /** Send the next user turn — a picked option, a suggested reply. */
  sendMessage: (
    message: string | { text: string; files?: FileUIPart[] }
  ) => void;
  /** Answer a tool the client executes. */
  addToolResult: (args: {
    tool: string;
    toolCallId: string;
    output: unknown;
  }) => void;
  /** Approve or deny a gated call; the SDK continues the turn. */
  addToolApprovalResponse: (args: {
    id: string;
    approved: boolean;
    reason?: string;
  }) => void;
  openCanvas: (ref: CanvasRef) => void;
  closeCanvas: () => void;
}

export interface ToolRendererProps {
  toolName: string;
  state: ToolPartState;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  /** The AI SDK's id for this call — required by `addToolResult`. */
  toolCallId?: string;
  /** Set while the call awaits or received an approval. */
  approvalId?: string;
  messageId: string;
  /** The message this part belongs to is still streaming. */
  isStreaming: boolean;
  /**
   * The message this part belongs to is the conversation's latest. A
   * card that offers the next turn — a question, suggested replies —
   * hides its controls on an earlier one.
   */
  isLastMessage: boolean;
  /** A read-only surface — the shared page. Cards hide their controls. */
  isReadonly: boolean;
  actions?: ToolRendererActions;
}

/** A call's row in the activity stream; the stream assigns the id. */
export type ToolActivityRow =
  Omit<AgentActivitySearch, "id"> | Omit<AgentActivityTool, "id">;

export interface ToolRenderer {
  /** Draws the call as its own card. Without one the call is a row in the activity stream. */
  component?: ComponentType<ToolRendererProps>;
  /** A message key (namespace-less, like `chatConfig.starters`) naming the call. */
  label?: string;
  /** The call's row, when the default row is not enough. `null` keeps the default. */
  activity?: (props: ToolRendererProps) => ToolActivityRow | null;
  /** The sources the call's output carries. Default: `output.sources`. */
  sources?: (output: unknown) => SourceItem[];
  /**
   * The tool's output also lives in the canvas, as this kind, when its
   * result does not say. A document the tool streams through
   * `createArtifactWriter` opens the canvas by itself.
   */
  canvas?: { kind: string };
}

export interface DataRendererProps {
  /** The part name without the `data-` prefix. */
  name: string;
  id?: string;
  data: unknown;
  messageId: string;
  isStreaming: boolean;
  /** As on `ToolRendererProps`: the part's message is the latest. */
  isLastMessage: boolean;
  isReadonly: boolean;
  actions?: ToolRendererActions;
}

/** What `TOOL_RENDERERS` maps a tool name to: an entry, or a card alone. */
export type ToolRendererEntry = ToolRenderer | ComponentType<ToolRendererProps>;
