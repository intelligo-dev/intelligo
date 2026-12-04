"use client";

/**
 * The tool cards the chat ships: the generic one every call can fall
 * back to, a saved document, a file's diff and a generated image. An
 * entry of `TOOL_RENDERERS` in `lib/chat-renderers.tsx` names one, or a
 * card of the product's own written against the same props.
 */

import { useTranslations } from "use-intl";

import { ArtifactCard } from "@showcase/components/chat/artifact-card";
import { FileDiff, type FileDiffLine } from "@showcase/components/ui/ai-file-diff";
import {
  ImageGeneration,
  type ImageGenerationStatus,
} from "@showcase/components/ui/ai-image-generation";
import {
  ToolResult,
  ToolResultOutput,
  type ToolResultStatus,
} from "@showcase/components/ui/ai-tool-result";

import { resolveToolRenderer } from "./resolve";
import type { CanvasRef, ToolPartState, ToolRendererProps } from "./types";

/** Maps a tool part's state to its `chat.toolCard.*` message key. */
const STATE_MESSAGE_KEY: Record<ToolPartState, string> = {
  "input-streaming": "toolCard.calling",
  "input-available": "toolCard.running",
  "approval-requested": "toolCard.needsApproval",
  "approval-responded": "toolCard.approved",
  "output-available": "toolCard.done",
  "output-error": "toolCard.error",
  "output-denied": "toolCard.denied",
};

const TOOL_RESULT_STATUS: Record<ToolPartState, ToolResultStatus> = {
  "input-streaming": "running",
  "input-available": "running",
  "approval-requested": "running",
  "approval-responded": "running",
  "output-available": "success",
  "output-error": "error",
  "output-denied": "cancelled",
};

/** `webSearch` → "Web search". */
export function toolLabel(toolName: string): string {
  const spaced = toolName
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/**
 * The call with its raw input and output. The activity stream shows
 * this under a row the reader opens; a card that has nothing better to
 * show yet can draw it too.
 */
export function DefaultToolCard({
  toolName,
  state,
  input,
  output,
  errorText,
}: ToolRendererProps) {
  const t = useTranslations("chat");
  const status = TOOL_RESULT_STATUS[state];
  const outputText =
    errorText ??
    (output === undefined
      ? undefined
      : typeof output === "string"
        ? output
        : JSON.stringify(output, null, 2));

  return (
    <ToolResult
      className="max-w-xl"
      tool={toolName}
      title={toolLabel(toolName)}
      status={status}
      kind="custom"
      statusLabels={{
        running: t(STATE_MESSAGE_KEY[state]),
        success: t("toolCard.done"),
        error: t("toolCard.error"),
        cancelled: t("toolCard.denied"),
      }}
      copyLabel={t("actions.copy")}
      copiedLabel={t("actions.copied")}
      copyText={outputText}
    >
      {input !== undefined ? (
        <div className="grid gap-1 px-3 pt-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("toolCard.input")}
          </span>
          <ToolResultOutput language="json">
            {typeof input === "string" ? input : JSON.stringify(input, null, 2)}
          </ToolResultOutput>
        </div>
      ) : null}
      {outputText !== undefined ? (
        <div className="grid gap-1 px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">
            {errorText ? t("toolCard.errorHeading") : t("toolCard.output")}
          </span>
          <ToolResultOutput language={errorText ? "text" : "json"}>
            {outputText}
          </ToolResultOutput>
        </div>
      ) : null}
    </ToolResult>
  );
}

function stringField(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * Renderer for a tool that produces a document. While the model writes
 * the call, the card shows the title and the last lines of the content
 * as they arrive; once the tool returns a `title` (and optionally a
 * `documentId`, `kind` and `content`) the whole card opens it. A
 * finished call with no title falls back to the generic card, so a tool
 * whose shape drifts renders honestly rather than blank.
 *
 * Opening lands in the canvas when the page has one, and on the
 * document's preview on the `/artifacts` page otherwise.
 */
export function ArtifactLinkCard(props: ToolRendererProps) {
  const {
    toolName,
    state,
    input,
    output,
    errorText,
    messageId,
    isReadonly,
    actions,
  } = props;
  const t = useTranslations("chat");

  const result =
    output && typeof output === "object"
      ? (output as Record<string, unknown>)
      : null;
  const draft =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : null;
  const title = stringField(result, "title") ?? stringField(draft, "title");

  if (state === "output-available" && !title)
    return <DefaultToolCard {...props} />;

  const kind =
    stringField(result, "kind") ??
    stringField(draft, "kind") ??
    resolveToolRenderer(toolName).canvas?.kind ??
    "text";
  const status =
    state === "output-error" || state === "output-denied"
      ? "error"
      : state === "output-available"
        ? "ready"
        : "streaming";
  const documentId =
    stringField(result, "documentId") ?? stringField(result, "id");
  const content = stringField(result, "content");
  const ref: CanvasRef = {
    id: documentId ?? messageId,
    kind,
    title: title ?? "",
    ...(documentId ? { documentId } : {}),
    ...(content !== undefined ? { content } : {}),
    status: "ready",
  };
  const canOpen = status === "ready" && !isReadonly;

  return (
    <ArtifactCard
      title={title || t("artifactCard.untitled")}
      kind={kind}
      status={status}
      error={errorText}
      preview={stringField(draft, "content")}
      onOpen={canOpen && actions ? () => actions.openCanvas(ref) : undefined}
      href={
        canOpen && !actions && documentId
          ? `/artifacts?document=${encodeURIComponent(documentId)}`
          : undefined
      }
    />
  );
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

/** A unified diff (`@@ -1,3 +1,4 @@` hunks) as the diff view's lines. */
export function parseUnifiedDiff(patch: string): FileDiffLine[] {
  const lines: FileDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (const raw of patch.split("\n")) {
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (raw.startsWith("+++") || raw.startsWith("---")) continue;
    if (raw.startsWith("diff ") || raw.startsWith("index ")) continue;
    const id = `${lines.length}`;
    if (raw.startsWith("+")) {
      lines.push({
        id,
        type: "added",
        newLine: newLine++,
        content: raw.slice(1),
      });
    } else if (raw.startsWith("-")) {
      lines.push({
        id,
        type: "removed",
        oldLine: oldLine++,
        content: raw.slice(1),
      });
    } else if (raw.startsWith(" ") || (raw === "" && lines.length > 0)) {
      lines.push({
        id,
        type: "context",
        oldLine: oldLine++,
        newLine: newLine++,
        content: raw.slice(1),
      });
    }
  }
  return lines;
}

/**
 * A tool that edits a file, drawn as the diff it applied: added and
 * removed lines stream in while the call runs, then the card settles.
 * It reads `path` (or `file`) and either `lines` (the diff view's own
 * shape) or `diff`/`patch` (a unified diff) from the output, falling
 * back to the input while the call is still running. Anything else
 * falls back to the generic card.
 */
export function FileDiffCard(props: ToolRendererProps) {
  const { state, input, output } = props;
  const t = useTranslations("chat");
  const result = recordOf(output) ?? recordOf(input);
  const file =
    stringField(result, "path") ??
    stringField(result, "file") ??
    stringField(recordOf(input), "path");
  const patch = stringField(result, "diff") ?? stringField(result, "patch");
  const given = result?.lines;
  const lines = Array.isArray(given)
    ? (given as FileDiffLine[])
    : patch
      ? parseUnifiedDiff(patch)
      : null;

  if (!file || !lines || state === "output-error" || state === "output-denied")
    return <DefaultToolCard {...props} />;

  return (
    <FileDiff
      className="max-w-2xl"
      file={file}
      lines={lines}
      status={state === "output-available" ? "complete" : "streaming"}
      copyText={patch}
      statusLabels={{
        streaming: t("fileDiff.applying"),
        complete: t("fileDiff.applied"),
      }}
      copyLabel={t("actions.copy")}
      copiedLabel={t("actions.copied")}
      changesLabel={t("fileDiff.changes")}
    />
  );
}

const IMAGE_STATUS: Record<ToolPartState, ImageGenerationStatus> = {
  "input-streaming": "queued",
  "input-available": "generating",
  "approval-requested": "queued",
  "approval-responded": "generating",
  "output-available": "complete",
  "output-error": "error",
  "output-denied": "error",
};

/**
 * A tool that makes an image: a shimmering frame while it works, the
 * image resolving out of a blur when it lands. It reads `url` (or
 * `imageUrl`, `image`, or the first of `images`) and an optional `alt`
 * from the output, and the `prompt` and `aspectRatio` from the input.
 */
export function ImageGenerationCard(props: ToolRendererProps) {
  const { state, input, output } = props;
  const t = useTranslations("chat");
  const request = recordOf(input);
  const result = recordOf(output);
  const first = Array.isArray(result?.images)
    ? recordOf((result.images as unknown[])[0])
    : null;
  const url =
    stringField(result, "url") ??
    stringField(result, "imageUrl") ??
    stringField(result, "image") ??
    stringField(first, "url");
  const status = IMAGE_STATUS[state];
  const prompt = stringField(request, "prompt");

  if (status === "complete" && !url) return <DefaultToolCard {...props} />;

  return (
    <ImageGeneration
      className="max-w-md"
      status={status}
      prompt={prompt}
      aspectRatio={stringField(request, "aspectRatio")?.replace(":", " / ")}
      statusLabels={{
        queued: t("imageGeneration.queued"),
        generating: t("imageGeneration.generating"),
        refining: t("imageGeneration.refining"),
        complete: t("imageGeneration.complete"),
        error: t("imageGeneration.error"),
      }}
    >
      {url ? (
        <img
          src={url}
          alt={stringField(result, "alt") ?? prompt ?? ""}
          className="size-full object-cover"
        />
      ) : null}
    </ImageGeneration>
  );
}
