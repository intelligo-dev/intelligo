import { defineTool, type ToolContext } from "eve/tools";

import { signPartnerToken, type PartnerActor } from "@/lib/agents/eve-auth";
import {
  forModel,
  PARTNER_TOOLS,
  transcript,
  type PartnerToolName,
} from "@/lib/agents/partner-schemas";

/**
 * The agent's way into the app.
 *
 * eve runs as its own service, so the partner's tools do their work in the
 * app (`app/api/partner/*`), where the ideas, billing and database live.
 * Each call carries a token for the caller of the current turn — the actor
 * the chat route signed and `channels/eve.ts` verified — so a tool acts for
 * exactly that workspace and user.
 */

function appUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_APP_URL;
  if (!base) throw new Error("NEXT_PUBLIC_APP_URL is not set");
  return `${base.replace(/\/$/, "")}${path}`;
}

/** Who the current turn is for, from its verified auth. */
export function actorOf(ctx: {
  session: { auth: ToolContext["session"]["auth"] };
}): PartnerActor {
  const attributes = ctx.session.auth.current?.attributes ?? {};
  const workspaceId = attributes.workspaceId;
  const userId = attributes.userId;
  const conversationId = attributes.conversationId;
  if (typeof workspaceId !== "string" || typeof userId !== "string") {
    throw new Error("This session has no partner caller");
  }
  return {
    workspaceId,
    userId,
    ...(typeof conversationId === "string" ? { conversationId } : {}),
  };
}

export async function callApp(
  actor: PartnerActor,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {}
): Promise<unknown> {
  const response = await fetch(appUrl(path), {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${signPartnerToken(actor)}`,
      ...(init.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal: init.signal,
  });
  if (!response.ok) {
    throw new Error(`The app answered ${response.status} to ${path}`);
  }
  return response.json();
}

/**
 * A partner tool as an eve tool: the model sees the shared schema; the
 * work runs in the app; what only the app needs (the card's markdown, the
 * tokens a tool's own model call spent) rides on the output for the chat
 * route to use, and is kept from the model.
 */
export function partnerTool(name: PartnerToolName) {
  const { description, inputSchema } = PARTNER_TOOLS[name];
  return defineTool({
    description,
    inputSchema,
    async execute(input: unknown, ctx: ToolContext) {
      return callApp(actorOf(ctx), `/api/partner/tools/${name}`, {
        method: "POST",
        body: {
          input,
          ...(name === "writeIdeaCard"
            ? { conversation: transcript(ctx.messages) }
            : {}),
        },
        signal: ctx.abortSignal,
      });
    },
    toModelOutput: (output: unknown) => ({
      type: "json",
      value: forModel(output),
    }),
  });
}
