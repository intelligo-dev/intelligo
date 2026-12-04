"use client";

/**
 * Canvas kinds — how a document opened beside the chat is shown and
 * edited, by `kind`. Consumer-owned, a plain object literal.
 *
 * A kind is the content component plus, optionally, its glyph and name
 * (on the transcript's card and the panel's header), a rendered
 * `preview` beside the source for content that has one, the extension
 * a download gets, actions in the panel's header (run, publish) and
 * toolbar items that send a message about the document ("Polish the
 * wording"). The framework ships `text`, `code`, `sheet` and `image`
 * (`@/components/chat/canvas/kinds`); a product adds its own — a
 * `report` kind that renders its JSON as a designed page, a `diagram`
 * kind on a graph library — by adding an entry here:
 *
 *   import { ReportCanvas } from "@showcase/components/reports/report-canvas";
 *
 *   export const CANVAS_KINDS: Record<string, CanvasKind> = {
 *     ...DEFAULT_CANVAS_KINDS,
 *     report: { content: ReportCanvas, icon: ChartIcon, labelKey: "reports.kind" },
 *   };
 *
 * A content component of your own takes `CanvasContentProps`, from
 * `@/components/chat/canvas/types`. The chat's `saveArtifact` tool and
 * `createArtifactWriter` name a kind; the canvas looks it up here and
 * falls back to `text` for one it does not know, so nothing renders
 * blank.
 */

import { DEFAULT_CANVAS_KINDS } from "@showcase/components/chat/canvas/kinds";
import type { CanvasKind } from "@showcase/components/chat/canvas/types";

export const CANVAS_KINDS: Record<string, CanvasKind> = {
  ...DEFAULT_CANVAS_KINDS,
};
