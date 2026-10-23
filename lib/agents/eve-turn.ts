import "server-only";

import type { UIMessageChunk } from "ai";
import type { StreamTurn } from "@intelligo-dev/chat";

import { signPartnerToken } from "@/lib/agents/eve-auth";
import { applyToolOutput } from "@/lib/agents/partner";
import { forModel } from "@/lib/agents/partner-schemas";
import { eveStreamTurn } from "@/lib/chat-eve";

/**
 * A chat turn on the eve partner (`agent/`).
 *
 * `eveStreamTurn` runs the turn and maps eve's events to this chat's
 * parts; this adds what the app does with a tool's output: the tokens a
 * card or a search spent on OpenRouter are billed to the turn, and a
 * written card opens in the canvas — the same `applyToolOutput` the
 * `streamText` partner uses. What only the app needs is then dropped
 * from the part the transcript keeps.
 *
 * eve is mounted on the app's own origin (`withEve` in `next.config.mjs`);
 * each turn signs a token for its caller and its model, which
 * `agent/channels/eve.ts` verifies and the agent's tools act for.
 */
export function partnerEveTurn(
  baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  fetchImpl: typeof fetch = fetch
): StreamTurn {
  const fetchWithCarry = carryOverWaits(fetchImpl);

  return async (turn, prepared, context) => {
    // The model the transport admitted the turn on, from the composer's
    // picker; the agent runs on it (`agent/agent.ts`) and the turn settles
    // on it, whatever id eve reports for the call.
    const run = eveStreamTurn({
      baseUrl,
      headers: () => ({
        authorization: `Bearer ${signPartnerToken({
          workspaceId: turn.workspaceId,
          userId: turn.userId,
          conversationId: turn.conversationId,
          model: context.modelId,
        })}`,
      }),
      fetch: fetchWithCarry,
    });
    const { stream, usage: reported } = await run(turn, prepared, context);
    const usage = reported.then((spent) => ({ ...spent, modelId: context.modelId }));
    const toolNames = new Map<string, string>();
    const applied = stream.pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        async transform(chunk, controller) {
          if (
            (chunk.type === "tool-input-start" || chunk.type === "tool-input-available") &&
            chunk.toolName
          ) {
            toolNames.set(chunk.toolCallId, chunk.toolName);
          }
          if (chunk.type === "tool-output-available" && !chunk.preliminary) {
            const name = toolNames.get(chunk.toolCallId) ?? "";
            await applyToolOutput(turn, name, chunk.output);
            controller.enqueue({ ...chunk, output: forModel(chunk.output) });
            return;
          }
          controller.enqueue(chunk);
        },
      })
    );
    return { stream: applied, usage };
  };
}

/**
 * eve ends every turn with `turn.completed` and then `session.waiting`.
 * `eveStreamTurn` stops reading at the first of them and keeps its cursor
 * there, so the next turn's read opens on the previous turn's
 * `session.waiting`, takes it for its own end and answers nothing — and
 * every reply after it arrives one turn late.
 *
 * A `session.waiting` at the very start of a read is always that leftover:
 * a read that parks on a question stops on its own `session.waiting`, so it
 * never starts with one. This renames such leading events on the way in, so
 * they still count towards the cursor but no longer end the turn.
 */
export function carryOverWaits(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await base(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!response.body || !/\/stream\?/.test(url)) return response;

    let leading = true;
    let buffer = "";
    const lines = new TransformStream<string, string>({
      transform(text, controller) {
        if (!leading) {
          controller.enqueue(text);
          return;
        }
        buffer += text;
        let newline = buffer.indexOf("\n");
        while (leading && newline !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.trim() && eventType(line) === "session.waiting") {
            controller.enqueue(`${JSON.stringify({ type: "session.waiting.carried" })}\n`);
          } else {
            controller.enqueue(`${line}\n`);
            if (line.trim()) leading = false;
          }
          newline = buffer.indexOf("\n");
        }
        if (!leading && buffer) {
          controller.enqueue(buffer);
          buffer = "";
        }
      },
      flush(controller) {
        if (buffer) controller.enqueue(buffer);
      },
    });
    const body = response.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(lines)
      .pipeThrough(new TextEncoderStream());
    return new Response(body, { status: response.status, headers: response.headers });
  };
}

function eventType(line: string): string | undefined {
  try {
    const event = JSON.parse(line) as { type?: unknown };
    return typeof event.type === "string" ? event.type : undefined;
  } catch {
    return undefined;
  }
}
