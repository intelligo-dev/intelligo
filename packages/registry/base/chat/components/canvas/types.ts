/**
 * What a canvas kind is made of. These arrive with the chat item, so a
 * kind can gain a field without an app's `lib/chat-canvas-config.tsx`
 * being touched; a kind of your own imports them from here.
 */

import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";

export interface CanvasContentProps {
  content: string;
  /** Streaming in, or settled. */
  status: "streaming" | "ready" | "error";
  /** The document title, for a kind that shows it. */
  title: string;
  /** Read-only: the shared page, an older version, a stream in progress. */
  isReadonly: boolean;
  /** The reader edited the document; the canvas keeps the draft until saved. */
  onChange?: (content: string) => void;
}

export interface CanvasActionContext {
  content: string;
  title: string;
  documentId?: string;
}

export interface CanvasAction {
  /** Accessible name and tooltip — a message key, resolved by the canvas. */
  labelKey: string;
  icon: LucideIcon;
  onClick: (context: CanvasActionContext) => void | Promise<void>;
}

export interface CanvasToolbarItem {
  /** A message key for the button's text. */
  labelKey: string;
  /** The message sent to the chat when clicked. */
  message: string;
}

export interface CanvasKind {
  content: ComponentType<CanvasContentProps>;
  /** The kind's glyph on its card and in the panel's header. */
  icon?: LucideIcon;
  /** A message key naming the kind — "Document", "Code". */
  labelKey?: string;
  /**
   * A rendered view of the document, offered beside its source when
   * `previewable` says this document has one.
   */
  preview?: ComponentType<CanvasContentProps>;
  previewable?: (title: string) => boolean;
  /** The extension a download gets when the title has none. */
  extension?: string;
  actions?: CanvasAction[];
  toolbar?: CanvasToolbarItem[];
}
