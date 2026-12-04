"use client";

/**
 * The canvas kinds the framework ships: `text` (ProseMirror over
 * markdown), `code` (CodeMirror, with a live preview for HTML and SVG),
 * `sheet` (a CSV grid) and `image`. `lib/chat-canvas-config.tsx` spreads
 * them into `CANVAS_KINDS` and adds a product's own.
 *
 * The editors load lazily: a document that is still streaming, or one
 * the reader may not edit, renders on the light viewers below and never
 * pulls the editor bundle.
 */

import { Suspense, lazy, type ReactNode } from "react";

import {
  CodeView,
  HtmlPreview,
  ImageView,
  SheetView,
  TextView,
  documentKindIcon,
  isPreviewableTitle,
} from "@showcase/components/ui/document-viewer";
import { Spinner } from "@showcase/components/ui/spinner";
import { chatConfig } from "@showcase/lib/chat-config";

import type { CanvasContentProps, CanvasKind } from "./types";

const TextEditor = lazy(() => import("@showcase/components/chat/canvas/text-editor"));
const CodeEditor = lazy(() => import("@showcase/components/chat/canvas/code-editor"));
const SheetEditor = lazy(() => import("@showcase/components/chat/canvas/sheet-editor"));

function Loading() {
  return (
    <div className="flex h-24 items-center justify-center text-muted-foreground">
      <Spinner />
    </div>
  );
}

/**
 * The viewers below are the shared ones
 * (`@/components/ui/document-viewer`), so a document reads the same
 * here as it does in the artifacts library. What stays here is the
 * editing: which kinds have an editor, and when it is allowed to load.
 */

/** Editable once settled; a rendered view while it streams or is read-only. */
function TextCanvas(props: CanvasContentProps) {
  if (props.isReadonly || props.status === "streaming" || !props.onChange) {
    return (
      <TextView
        content={props.content}
        title={props.title}
        streaming={props.status === "streaming"}
      />
    );
  }
  return (
    <Suspense fallback={<Loading />}>
      <TextEditor {...props} />
    </Suspense>
  );
}

function CodeCanvas(props: CanvasContentProps) {
  if (props.isReadonly || props.status === "streaming" || !props.onChange) {
    return <CodeView content={props.content} title={props.title} />;
  }
  return (
    <Suspense fallback={<Loading />}>
      <CodeEditor {...props} />
    </Suspense>
  );
}

function CodePreview({ content, title }: CanvasContentProps) {
  return <HtmlPreview content={content} title={title} />;
}

function SheetCanvas(props: CanvasContentProps) {
  if (props.status === "streaming") {
    return <SheetView content={props.content} title={props.title} />;
  }
  return (
    <Suspense fallback={<Loading />}>
      <SheetEditor {...props} />
    </Suspense>
  );
}

// Read with `in`: a config written before the field existed still
// compiles, and loads no image.
const IMAGE_HOSTS =
  "imageHosts" in chatConfig
    ? (chatConfig.imageHosts as string[] | undefined)
    : undefined;

/**
 * A generated image: the content is a data URL, or an https URL on one
 * of the hosts `chatConfig.imageHosts` names for replies.
 */
function ImageCanvas({ content, title }: CanvasContentProps): ReactNode {
  if (!content) return null;
  return (
    <ImageView content={content} title={title} imagePrefixes={IMAGE_HOSTS} />
  );
}

export const DEFAULT_CANVAS_KINDS: Record<string, CanvasKind> = {
  text: {
    content: TextCanvas,
    icon: documentKindIcon("text"),
    labelKey: "chat.canvas.kinds.text",
    extension: "md",
  },
  code: {
    content: CodeCanvas,
    icon: documentKindIcon("code"),
    labelKey: "chat.canvas.kinds.code",
    preview: CodePreview,
    previewable: isPreviewableTitle,
    extension: "txt",
  },
  sheet: {
    content: SheetCanvas,
    icon: documentKindIcon("sheet"),
    labelKey: "chat.canvas.kinds.sheet",
    extension: "csv",
  },
  image: {
    content: ImageCanvas,
    icon: documentKindIcon("image"),
    labelKey: "chat.canvas.kinds.image",
    extension: "png",
  },
};
