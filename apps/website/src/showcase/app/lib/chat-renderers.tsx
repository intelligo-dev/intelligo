"use client";

/**
 * How a tool, and any runtime's data part, shows up in the chat.
 *
 * This is the extension point a product uses most. Adding a tool to
 * the agent is one entry in `TOOL_RENDERERS` below — a plain object
 * literal in source you own; there is no `register()` call, nothing
 * runs as an import side effect, and a product package's
 * card compiles against the structural props in
 * `components/chat/renderers/types.ts` rather than against the AI
 * SDK's types.
 *
 * This file holds the two maps and nothing else. The shapes its
 * entries are written against, the cards the chat ships and the code
 * that reads the maps live under `components/chat/renderers/`, which
 * `intelligo sync` keeps current: a release can add a prop or fix a
 * card without this file, which is yours, having to change.
 *
 * A tool call is either a row in the activity stream — the one-line
 * "Searched the web ▸" the agent's work folds into — or its own card.
 * A tool with no entry is a row. An entry is a component (a card), or
 * `{ component?, label?, activity?, sources?, canvas? }`:
 *
 *   - `component` draws the call as its own card, in every state the
 *     SDK has (`input-streaming` → `output-available`, and the approval
 *     states of a gated tool). Without one the call is a row.
 *   - `label` is a message key naming the call in its row and in the
 *     stream's status line, in place of the tool's raw name
 *     ("Generating report…").
 *   - `activity` builds the call's row when the default is not enough.
 *     The default reads the input's first string as the target, and a
 *     call whose input has a `query` renders as a search, its results
 *     from `sources`.
 *   - `sources` reads the sources the call's output carries, which
 *     become the answer's citations. The default reads `output.sources`
 *     (`{ url, title?, domain?, snippet?, index? }[]`).
 *   - `canvas` says the tool's output also lives in the side panel
 *     (`lib/chat-canvas-config.tsx` decides how a `kind` renders). A
 *     document the tool streams with `createArtifactWriter` opens the
 *     canvas by itself; a card's Open reopens it.
 *
 * `actions` is what a card can do back to the conversation: send the
 * next user turn (a quiz option, a suggested reply), answer a tool
 * that runs client-side, approve or deny a gated call, open or close
 * the canvas.
 *
 * `DATA_RENDERERS` is the same seam for `data-*` parts — what a
 * Mastra workflow, an eve subagent or a product's own `turn.write`
 * emits. The framework's `data-chat-*` parts have renderers in
 * `components/chat/data-parts.tsx`; Mastra's arrive under their own
 * names and render on the activity timeline.
 */

import type { ComponentType } from "react";

import {
  MastraNetworkActivity,
  MastraToolAgentActivity,
  MastraToolAgentStepActivity,
  MastraWorkflowActivity,
  MastraWorkflowStepActivity,
} from "@showcase/components/chat/agent-activity";
import {
  ChatAgentCard,
  ChatArtifactCard,
  ChatAuthorizationCard,
  ChatQuestionCard,
  ChatTaskCard,
} from "@showcase/components/chat/data-parts";
import {
  ArtifactLinkCard,
  FileDiffCard,
  ImageGenerationCard,
} from "@showcase/components/chat/renderers/cards";
import type {
  DataRendererProps,
  ToolRendererEntry,
} from "@showcase/components/chat/renderers/types";

/**
 * Tool name → how its call renders.
 *
 * Ships with three entries. `saveArtifact` is the convention this
 * catalogue uses for "the assistant produced a document": its card
 * links into the `artifacts` page and opens the document in the canvas.
 * `editFile` draws a diff and `generateImage` an image, for any tool of
 * those names.
 *
 * Add your own the same way:
 *
 *   import { WeatherCard } from "@showcase/components/chat/tools/weather-card";
 *
 *   export const TOOL_RENDERERS: Record<string, ToolRendererEntry> = {
 *     saveArtifact: { component: ArtifactLinkCard, canvas: { kind: "text" } },
 *     applyPatch: FileDiffCard,        // any tool that returns a diff
 *     createImage: ImageGenerationCard, // any tool that returns an image
 *     getWeather: WeatherCard,
 *     lookupInvoice: { label: "invoices.lookingUp" },
 *     generateReport: { component: ReportCard, label: "reports.generating", canvas: { kind: "text" } },
 *   };
 *
 * A card of your own takes `ToolRendererProps`, from
 * `@/components/chat/renderers/types`.
 */
export const TOOL_RENDERERS: Record<string, ToolRendererEntry> = {
  saveArtifact: { component: ArtifactLinkCard, canvas: { kind: "text" } },
  editFile: FileDiffCard,
  generateImage: ImageGenerationCard,
};

/**
 * `data-*` part name (without the prefix) → its renderer. The
 * framework's own parts and Mastra's are shipped; a product adds the
 * parts its tools write with `turn.write`.
 */
export const DATA_RENDERERS: Record<
  string,
  ComponentType<DataRendererProps>
> = {
  "chat-task": ChatTaskCard,
  "chat-agent": ChatAgentCard,
  "chat-artifact": ChatArtifactCard,
  "chat-question": ChatQuestionCard,
  "chat-authorization": ChatAuthorizationCard,
  workflow: MastraWorkflowActivity,
  "workflow-step": MastraWorkflowStepActivity,
  network: MastraNetworkActivity,
  "tool-agent": MastraToolAgentActivity,
  "tool-agent-step": MastraToolAgentStepActivity,
};
