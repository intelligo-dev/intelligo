"use client";

/**
 * How a saved document reads when nobody is editing it. The chat's canvas
 * and the artifacts library both compose it, so a document reads the same
 * in both: how its title names a language, how it is drawn, which glyph
 * stands for its kind. Editing and the words for a kind stay with each item.
 */

import type { ComponentProps } from "react";
import {
  FileCodeIcon,
  FileTextIcon,
  ImageIcon,
  SheetIcon,
  type LucideIcon,
} from "lucide-react";

import { CodeBlock } from "@showcase/components/ui/ai-code-block";
import { Markdown } from "@showcase/components/ui/ai-markdown";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  cs: "csharp",
  sh: "bash",
  sql: "sql",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  html: "html",
  htm: "html",
  svg: "xml",
  css: "css",
};

type CodeLanguage = ComponentProps<typeof CodeBlock>["language"];

/** A title's file extension, lower-cased: `report.PY` → `py`. */
export function extensionOf(title: string): string | undefined {
  const match = /\.([a-z0-9]{1,8})$/i.exec(title.trim());
  return match?.[1]?.toLowerCase();
}

export function languageOf(title: string): CodeLanguage {
  return (LANGUAGE_BY_EXTENSION[extensionOf(title) ?? ""] ??
    "text") as CodeLanguage;
}

/**
 * The name a downloaded document gets: its title, with an extension.
 * Takes the fallback extension rather than a kind, so nothing here has
 * to know what a canvas kind is.
 */
export function fileNameOf(title: string, extension?: string): string {
  if (extensionOf(title)) return title.trim();
  const base = title.trim().replace(/[\\/:*?"<>|]+/g, "-") || "document";
  return `${base}.${extension ?? "txt"}`;
}

const PREVIEWABLE_EXTENSIONS = new Set(["html", "htm", "svg"]);

/** Whether this document has a rendered form worth offering. */
export function isPreviewableTitle(title: string): boolean {
  return PREVIEWABLE_EXTENSIONS.has(extensionOf(title) ?? "");
}

const KIND_ICONS: Record<string, LucideIcon> = {
  text: FileTextIcon,
  code: FileCodeIcon,
  sheet: SheetIcon,
  image: ImageIcon,
};

/** A kind's glyph; an unknown kind reads as a document. */
export function documentKindIcon(kind: string): LucideIcon {
  return KIND_ICONS[kind] ?? FileTextIcon;
}

/**
 * What a download of this kind is called when the title carries no
 * extension of its own. One table, so both surfaces offer a download
 * under the same extension.
 */
const KIND_EXTENSIONS: Record<string, string> = {
  text: "md",
  code: "txt",
  sheet: "csv",
  image: "png",
};

export function documentKindExtension(kind: string): string | undefined {
  return KIND_EXTENSIONS[kind];
}

export interface DocumentViewProps {
  content: string;
  title: string;
  /** Still arriving, so markdown renders incrementally. */
  streaming?: boolean;
  /**
   * URL prefixes an image document may load from, e.g.
   * `https://cdn.example.com/`. None by default: only an image that is
   * its own data is drawn.
   */
  imagePrefixes?: readonly string[];
}

/** Notes and drafts: markdown, with maths and diagrams. */
export function TextView({ content, streaming }: DocumentViewProps) {
  return (
    <div className="prose prose-sm max-w-none dark:prose-invert">
      <Markdown mode={streaming ? "streaming" : "static"}>{content}</Markdown>
    </div>
  );
}

export function CodeView({ content, title }: DocumentViewProps) {
  return <CodeBlock code={content} language={languageOf(title)} showLineNumbers />;
}

/** A sheet as its raw rows — a grid is an editor's job. */
export function SheetView({ content }: DocumentViewProps) {
  return (
    <pre className="overflow-auto font-mono text-xs leading-relaxed whitespace-pre">
      {content}
    </pre>
  );
}

/** `https://host/…`: a prefix that names a whole host, so no other host can begin with it. */
function httpsPrefix(prefix: string): string | null {
  if (/^https:\/\/[^/\s]+$/.test(prefix)) return `${prefix}/`;
  return /^https:\/\/[^/\s]+\//.test(prefix) ? prefix : null;
}

/**
 * Whether an image document may be drawn: its content is the image
 * itself (a `data:image/…` or `blob:` URL), or an https address under
 * one of `imagePrefixes`. Anything else would be fetched from a host
 * the app never named.
 */
export function isLoadableImage(
  content: string,
  imagePrefixes: readonly string[] = []
): boolean {
  if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(content)) return true;
  if (content.startsWith("blob:")) return true;
  if (!content.startsWith("https://")) return false;
  return imagePrefixes.some((prefix) => {
    const whole = httpsPrefix(prefix);
    return whole !== null && content.startsWith(whole);
  });
}

/**
 * A generated image: the content is a data URL, or an https URL under a
 * prefix the app named in `imagePrefixes`. The document is written by a
 * model that may have been steered by what it read, and an image address
 * is fetched on render with whatever its URL carries, so one from any
 * other host is shown as its address and not loaded.
 */
export function ImageView({ content, title, imagePrefixes }: DocumentViewProps) {
  if (!content) return null;
  if (!isLoadableImage(content, imagePrefixes)) {
    return (
      <p className="font-mono text-xs break-all text-muted-foreground">
        {content}
      </p>
    );
  }
  return (
    <img
      src={content}
      alt={title}
      className="mx-auto max-h-full max-w-full rounded-lg object-contain"
    />
  );
}

/**
 * What a preview may load: nothing from the network. The page is
 * written by a model that may have been steered by what it read, and
 * an image, a stylesheet or a fetch to any server would carry whatever
 * the page puts in its URL there. Inline scripts, styles and data/blob
 * images still work, so a self-contained page or SVG renders.
 */
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/**
 * An HTML page or an SVG, rendered in a sandbox: scripts run, but in an
 * opaque origin with no access to the app, its cookies or its storage,
 * and under `PREVIEW_CSP`, with no reach to the network. The document
 * asks for a light canvas, so a page written without a background reads
 * as it would on its own.
 */
export function HtmlPreview({ content, title }: DocumentViewProps) {
  return (
    <iframe
      title={title}
      sandbox="allow-scripts"
      srcDoc={`<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><meta name="color-scheme" content="light">${content}`}
      className="size-full min-h-96 rounded-lg border"
    />
  );
}

/**
 * A document drawn by its kind. An unknown kind — a product's own —
 * falls back to plain text rather than to nothing, which is the same
 * promise the canvas makes when it cannot resolve a kind.
 */
export function DocumentView({
  kind,
  ...props
}: DocumentViewProps & { kind: string }) {
  switch (kind) {
    case "code":
      return <CodeView {...props} />;
    case "sheet":
      return <SheetView {...props} />;
    case "image":
      return <ImageView {...props} />;
    case "text":
      return <TextView {...props} />;
    default:
      return (
        <div className="text-sm leading-relaxed whitespace-pre-wrap">
          {props.content}
        </div>
      );
  }
}
