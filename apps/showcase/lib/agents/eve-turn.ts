import "server-only";

import type { UIMessage, UIMessageChunk } from "ai";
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
  return async (turn, prepared, context) => {
    const fetchWithCarry = carryOverWaits(
      reopenLostSessions(fetchImpl, earlierTalk(prepared.messages))
    );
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
    const usage = reported.then((spent) => ({
      ...spent,
      modelId: context.modelId,
    }));
    const toolNames = new Map<string, string>();
    const applied = stream.pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        async transform(chunk, controller) {
          if (
            (chunk.type === "tool-input-start" ||
              chunk.type === "tool-input-available") &&
            chunk.toolName
          ) {
            toolNames.set(chunk.toolCallId, chunk.toolName);
          }
          // A turn that answers a question resumes with the result of the
          // call that asked it, which was made in the previous turn's
          // message. This message has no such call, and a result for a
          // call it lacks fails the whole stream. The answer is already
          // the founder's message.
          if (
            (chunk.type === "tool-output-available" ||
              chunk.type === "tool-output-error") &&
            !toolNames.has(chunk.toolCallId)
          ) {
            return;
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
 * Where eve's turns end, as `eveStreamTurn` reads them. It stops at
 * `turn.completed` or `session.waiting` and keeps its cursor there; eve
 * 0.82 does not always end a turn that way.
 *
 * - A finished turn ends with `turn.completed` and then `session.waiting`.
 *   The cursor stops before the `session.waiting`, so the next read opens
 *   on it, takes it for its own end and answers nothing, and every reply
 *   after it arrives one turn late. A `session.waiting` at the very start
 *   of a read is always that leftover, so it is renamed: it still counts
 *   towards the cursor but no longer ends the turn.
 * - A turn that asks the founder a question (or for an approval) parks
 *   with `input.requested` and then `turn.waiting`, with no
 *   `session.waiting`. Read as is, the turn never ends: the stream is held
 *   open until the connection drops, the cursor is never saved and the
 *   next turn replays this one. That `turn.waiting` is renamed to
 *   `session.waiting`, the end `eveStreamTurn` knows.
 */
export function carryOverWaits(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await base(input, init);
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!response.body || !/\/stream\?/.test(url)) return response;

    let leading = true;
    let asked = false;
    let buffer = "";
    const renamed = (line: string): string => {
      if (!line.trim()) return line;
      const type = eventType(line);
      if (leading && type === "session.waiting") {
        return JSON.stringify({ type: "session.waiting.carried" });
      }
      leading = false;
      if (type === "input.requested") asked = true;
      if (asked && type === "turn.waiting") {
        return JSON.stringify({ type: "session.waiting" });
      }
      return line;
    };
    const lines = new TransformStream<string, string>({
      transform(text, controller) {
        buffer += text;
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          controller.enqueue(`${renamed(buffer.slice(0, newline))}\n`);
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
        }
      },
      flush(controller) {
        if (buffer) controller.enqueue(renamed(buffer));
      },
    });
    const body = response.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(lines)
      .pipeThrough(new TextEncoderStream());
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  };
}

/**
 * A conversation whose eve session is gone gets a new one that knows what
 * was said.
 *
 * `eveStreamTurn` opens a new session when eve answers 404, 409 or 410 to
 * a message for the old one. A session eve can no longer run answers 500
 * instead — `eve dev` does not resume a session across a restart — and the
 * turn fails. Such a 500 is answered here as a 410.
 *
 * A new session starts with only the newest message, since eve holds the
 * conversation in the session. So when one is opened for a conversation
 * that already has messages, the earlier ones go in front of it.
 */
export function reopenLostSessions(
  base: typeof fetch,
  earlier: string
): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    );
    const posting = (init?.method ?? "GET").toUpperCase() === "POST";
    if (posting && earlier && /\/eve\/v1\/session$/.test(url.pathname)) {
      return base(input, {
        ...init,
        body: withEarlierTalk(init?.body, earlier),
      });
    }
    const response = await base(input, init);
    if (
      posting &&
      response.status === 500 &&
      /\/eve\/v1\/session\/[^/]+$/.test(url.pathname)
    ) {
      return new Response(null, { status: 410 });
    }
    return response;
  };
}

/** The conversation before its newest message, as the partner would read it. */
function earlierTalk(messages: readonly UIMessage[]): string {
  return messages
    .slice(0, -1)
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const text = m.parts
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("")
        .trim();
      return text
        ? `${m.role === "user" ? "Founder" : "Partner"}: ${text}`
        : "";
    })
    .filter(Boolean)
    .join("\n\n")
    .slice(-24_000);
}

function withEarlierTalk(body: BodyInit | null | undefined, earlier: string) {
  if (typeof body !== "string") return body;
  const payload = JSON.parse(body) as { message?: unknown };
  const intro = `(This conversation continues from an earlier session. What was said so far:)\n\n${earlier}\n\n(The founder's new message:)\n\n`;
  if (typeof payload.message === "string") {
    payload.message = intro + payload.message;
  } else if (Array.isArray(payload.message)) {
    payload.message = [{ type: "text", text: intro }, ...payload.message];
  } else {
    return body;
  }
  return JSON.stringify(payload);
}

function eventType(line: string): string | undefined {
  try {
    const event = JSON.parse(line) as { type?: unknown };
    return typeof event.type === "string" ? event.type : undefined;
  } catch {
    return undefined;
  }
}
