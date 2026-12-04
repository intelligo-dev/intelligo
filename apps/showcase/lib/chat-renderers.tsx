/**
 * How the partner's tools and data parts render in the thread.
 *
 * The three product tools draw cards of their own
 * (`components/ideas/tool-cards.tsx`): the idea card, which also opens in
 * the canvas, the unit-economics tiles and the build plan. The rest are
 * the framework's, as shipped. The types an entry is written against,
 * the framework's cards and the lookups arrive with the chat item, in
 * `components/chat/renderers/`.
 */

import type { ComponentType } from "react";

import {
  MastraNetworkActivity,
  MastraToolAgentActivity,
  MastraToolAgentStepActivity,
  MastraWorkflowActivity,
  MastraWorkflowStepActivity,
} from "@/components/chat/agent-activity";
import {
  ChatAgentCard,
  ChatArtifactCard,
  ChatAuthorizationCard,
  ChatQuestionCard,
  ChatTaskCard,
} from "@/components/chat/data-parts";
import {
  ArtifactLinkCard,
  FileDiffCard,
  ImageGenerationCard,
} from "@/components/chat/renderers/cards";
import type {
  DataRendererProps,
  ToolRendererEntry,
} from "@/components/chat/renderers/types";
import {
  BuildMapResult,
  EconomicsResult,
  IdeaCardResult,
} from "@/components/ideas/tool-cards";

/** Tool name → how its call renders. */
export const TOOL_RENDERERS: Record<string, ToolRendererEntry> = {
  saveArtifact: { component: ArtifactLinkCard, canvas: { kind: "text" } },
  writeIdeaCard: { component: IdeaCardResult, canvas: { kind: "text" } },
  computeUnitEconomics: EconomicsResult,
  mapToIntelligo: BuildMapResult,
  editFile: FileDiffCard,
  generateImage: ImageGenerationCard,
};

/** `data-*` part name (without the prefix) → its renderer. */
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
