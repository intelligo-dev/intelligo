/**
 * Looks a tool or a data part up in the maps of `lib/chat-renderers.tsx`.
 * The seam holds what a product chose; this is how the chat reads it,
 * and it arrives with the item, so a change to the reading reaches an
 * app without the app's seam being touched.
 */

import type { ComponentType } from "react";

import { DATA_RENDERERS, TOOL_RENDERERS } from "@showcase/lib/chat-renderers";

import { DefaultToolCard } from "./cards";
import type {
  DataRendererProps,
  ToolRenderer,
  ToolRendererProps,
} from "./types";

export function resolveToolRenderer(
  toolName: string
): ToolRenderer & { component: ComponentType<ToolRendererProps> } {
  const entry = TOOL_RENDERERS[toolName];
  if (!entry) return { component: DefaultToolCard };
  if (typeof entry === "function") return { component: entry };
  return { ...entry, component: entry.component ?? DefaultToolCard };
}

/** Whether a tool has an entry of its own. */
export function hasToolRenderer(toolName: string): boolean {
  return toolName in TOOL_RENDERERS;
}

/** Whether a tool's call draws its own card rather than a row in the activity stream. */
export function hasToolCard(toolName: string): boolean {
  const entry = TOOL_RENDERERS[toolName];
  if (!entry) return false;
  return typeof entry === "function" || Boolean(entry.component);
}

/** The component a tool's call renders with. */
export function getToolRenderer(
  toolName: string
): ComponentType<ToolRendererProps> {
  return resolveToolRenderer(toolName).component;
}

export function getDataRenderer(
  name: string
): ComponentType<DataRendererProps> | null {
  return DATA_RENDERERS[name] ?? null;
}
