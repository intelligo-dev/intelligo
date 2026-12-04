---
title: Tool renderers
description: A tool your agent calls renders as a row in the activity stream, or as its own card — inline or in the side canvas — through one object in source you own.
order: 3
---

The chat speaks the AI SDK's `UIMessage` — text, reasoning, tool calls with their approval states, sources, files, data parts — and renders all of it through one switch. What a product adds is an entry in `lib/chat-renderers.tsx`.

## Rows and cards

A tool with no entry renders as a **row** in the agent's activity stream ("Searched the web ▸"). An entry turns it into a **card**, or refines the row:

```tsx title="lib/chat-renderers.tsx"
export const TOOL_RENDERERS: Record<string, ToolRendererEntry> = {
  saveArtifact: { component: ArtifactLinkCard, canvas: { kind: "text" } },
  getWeather: WeatherCard,
  lookupInvoice: { label: "invoices.lookingUp" },
  generateReport: { component: ReportCard, label: "reports.generating", canvas: { kind: "text" } },
};
```

| Field       | What it does                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| `component` | Draws the call as its own card, in every state: input streaming → output available, and the approval states of a gated tool |
| `label`     | A message key naming the call in its row and in the status line, instead of the raw tool name                               |
| `activity`  | Builds the row when the default isn't enough                                                                                |
| `sources`   | Reads citations from the tool's output; the default reads `output.sources`                                                  |
| `canvas`    | The output also lives in the side panel; `lib/chat-canvas-config.tsx` decides how its `kind` renders                        |

There is no `register()` call: the object is plain source, populated at build time.

The seam holds the two maps and nothing else. The props a card takes (`ToolRendererProps`, in `components/chat/renderers/types.ts`), the cards the chat ships (`components/chat/renderers/cards.tsx`) and the code that reads the maps are installed files that `intelligo sync` keeps current, so a release can add a prop or fix a card without touching your seam. A card of your own imports its props from there:

```tsx title="components/chat/tools/weather-card.tsx"
import type { ToolRendererProps } from "@/components/chat/renderers/types";

export function WeatherCard({ output, state }: ToolRendererProps) {
  // …
}
```

## Cards can act

A card receives `actions`: send the next user turn (a quiz option, a suggested reply), answer a tool that runs client-side, approve or deny a gated call, open or close the canvas. It also receives `isLastMessage`: a card that offers the next turn hides its controls on an earlier message, where the turn after it already answered.

A call's citations come from its output's `sources`. Two sources with the same `url` are listed once; give each section of one document its own `url` with a `#fragment`, or number the sources with `index`, to keep them apart.

## Data parts

`DATA_RENDERERS` is the same seam for `data-*` parts — what a Mastra workflow, another runtime or your own `turn.write()` emits. The framework's `data-chat-*` parts (status, plan, artifact, question and others) already have renderers.

## Streaming a document

A server tool can stream a document straight into the canvas:

```ts
const writer = createArtifactWriter(turn, { kind: "text", title: "Quarterly report" });
writer.append(delta);
await writer.finish({ documentId });
```

The canvas opens by itself; a card's Open reopens it.
