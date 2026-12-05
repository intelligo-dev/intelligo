import { bearerToken, verifyPartnerToken } from "@/lib/agents/eve-auth";
import { runPartnerTool } from "@/lib/agents/partner";
import { isPartnerToolName, PARTNER_TOOLS } from "@/lib/agents/partner-schemas";

/**
 * POST: one partner tool call from the eve agent (`agent/tools/`).
 *
 * eve runs as its own service, so its tools reach the app's ideas,
 * billing and database through here rather than importing them. The
 * caller proves who the call is for with a token signed by the shared
 * secret (`lib/agents/eve-auth.ts`); the input is checked against the
 * same schema the model was given.
 *
 * Body: `{ input, conversation? }` — `conversation` is the transcript the
 * card writer reads.
 */

// A card is a model call and a few writes; a search is one model call.
export const maxDuration = 120;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tool: string }> }
) {
  const token = bearerToken(request);
  const actor = token ? verifyPartnerToken(token) : null;
  if (!actor) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { tool } = await params;
  if (!isPartnerToolName(tool)) {
    return Response.json({ error: "unknown_tool" }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as {
    input?: unknown;
    conversation?: unknown;
  } | null;
  const parsed = PARTNER_TOOLS[tool].inputSchema.safeParse(body?.input ?? {});
  if (!parsed.success) {
    return Response.json(
      { error: "invalid_input", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const output = await runPartnerTool(actor, tool, parsed.data, {
    conversation:
      typeof body?.conversation === "string"
        ? body.conversation.slice(-12_000)
        : "",
    abortSignal: request.signal,
  });
  return Response.json(output, { headers: { "cache-control": "no-store" } });
}
