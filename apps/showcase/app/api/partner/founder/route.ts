import { bearerToken, verifyPartnerToken } from "@/lib/agents/eve-auth";
import { founderContext } from "@/lib/agents/founder-profile";

/**
 * GET: what the founder told onboarding, as a line for the partner's
 * prompt. Read by the eve agent when a session starts
 * (`agent/instructions/founder.ts`), with the same signed token as the
 * tool route.
 */
export async function GET(request: Request) {
  const token = bearerToken(request);
  const actor = token ? verifyPartnerToken(token) : null;
  if (!actor) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(
    { context: (await founderContext(actor)).trim() },
    { headers: { "cache-control": "no-store" } }
  );
}
