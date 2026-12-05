import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Who a partner call is for, carried between the app and its eve agent.
 *
 * The chat route signs one for each turn and sends it to eve as a bearer
 * token; eve's channel checks it and puts the actor on the session's auth.
 * An eve tool signs a fresh one from that auth to call the app's tool
 * route. Tenancy therefore always comes from a signature, never from what
 * the model wrote.
 *
 * Imported by the eve agent as well as the app, so no `server-only` and
 * nothing beyond `node:crypto`.
 */

export type PartnerActor = {
  workspaceId: string;
  userId: string;
  conversationId?: string;
  /** The model the turn was admitted and is billed on, from the chat's picker. */
  model?: string;
};

/** Long enough for a turn with a card in it, short enough to be useless if it leaks. */
const TTL_SECONDS = 10 * 60;

function secret(): string {
  const value =
    process.env.EVE_SERVICE_SECRET || process.env.BETTER_AUTH_SECRET;
  if (!value || value.length < 32) {
    throw new Error(
      "EVE_SERVICE_SECRET (or BETTER_AUTH_SECRET) must be at least 32 characters"
    );
  }
  return value;
}

// Its own key, so a token signed here can never pass for an auth cookie.
const sign = (payload: string) =>
  createHmac("sha256", `idea-partner:eve:${secret()}`)
    .update(payload)
    .digest("base64url");

export function signPartnerToken(
  actor: PartnerActor,
  now = Date.now()
): string {
  const payload = Buffer.from(
    JSON.stringify({
      w: actor.workspaceId,
      u: actor.userId,
      ...(actor.conversationId ? { c: actor.conversationId } : {}),
      ...(actor.model ? { m: actor.model } : {}),
      exp: Math.floor(now / 1000) + TTL_SECONDS,
    })
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyPartnerToken(
  token: string,
  now = Date.now()
): PartnerActor | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
  if (typeof claims.w !== "string" || !claims.w) return null;
  if (typeof claims.u !== "string" || !claims.u) return null;
  return {
    workspaceId: claims.w,
    userId: claims.u,
    ...(typeof claims.c === "string" && claims.c
      ? { conversationId: claims.c }
      : {}),
    ...(typeof claims.m === "string" && claims.m ? { model: claims.m } : {}),
  };
}

/** The bearer token on a request, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() || null : null;
}
