/**
 * Looks a canvas kind up in `CANVAS_KINDS` of
 * `lib/chat-canvas-config.tsx`. The seam holds the kinds a product
 * chose; this is how the chat reads them, and it arrives with the item,
 * so a change to the reading reaches an app without its seam being
 * touched.
 */

import {
  extensionOf,
  fileNameOf as fileNameFor,
  languageOf,
} from "@showcase/components/ui/document-viewer";
import { CANVAS_KINDS } from "@showcase/lib/chat-canvas-config";

import { DEFAULT_CANVAS_KINDS } from "./kinds";
import type { CanvasKind } from "./types";

/**
 * Re-exported, not redefined: the canvas and the transcript's artifact
 * card ask this module for them.
 */
export { extensionOf, languageOf };

/** The kind a document renders with: `text` for one nothing names. */
export function resolveCanvasKind(kind: string): CanvasKind {
  const kinds: Record<string, CanvasKind> = CANVAS_KINDS;
  return kinds[kind] ?? kinds.text ?? DEFAULT_CANVAS_KINDS.text!;
}

/** The name a downloaded document gets: its title, with an extension. */
export function fileNameOf(title: string, kind: CanvasKind): string {
  return fileNameFor(title, kind.extension);
}
