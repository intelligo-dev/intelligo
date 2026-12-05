import { withAuthChallenges, type AuthFn } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

import { bearerToken, verifyPartnerToken } from "@/lib/agents/eve-auth";

/**
 * Only the app's chat route talks to this agent. It signs a token for
 * each turn (`lib/agents/eve-turn.ts`); the actor in it becomes the
 * session's caller, which the tools act for. The routes are same-origin
 * with the app, so a browser could reach them — without a token it gets
 * a 401.
 */
const partnerCaller: AuthFn<Request> = withAuthChallenges(
  (request) => {
    const token = bearerToken(request);
    const actor = token ? verifyPartnerToken(token) : null;
    if (!actor) return null;
    return {
      authenticator: "idea-partner",
      principalId: actor.userId,
      principalType: "user",
      attributes: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        ...(actor.conversationId
          ? { conversationId: actor.conversationId }
          : {}),
        ...(actor.model ? { model: actor.model } : {}),
      },
    };
  },
  [{ scheme: "Bearer" }]
);

export default eveChannel({ auth: [partnerCaller] });
