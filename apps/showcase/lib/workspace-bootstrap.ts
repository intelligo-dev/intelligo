import "server-only";

import type { WorkspaceCreated } from "@intelligo-dev/auth";
import { createLogger } from "@intelligo-dev/core/logger";
import { createNotification } from "@intelligo-dev/core/notifications";

import { SAMPLE_CARD } from "@/lib/ideas/sample";
import { createIdea } from "@/lib/ideas/service";

/**
 * What a new workspace starts with, bound from the composition root: an
 * example card on the board and a note pointing at the partner. Each is
 * best-effort — a missing example is not worth failing a sign-up over.
 */

const log = createLogger("WorkspaceBootstrap");

export async function onWorkspaceCreated({
  workspaceId,
  userId,
}: WorkspaceCreated): Promise<void> {
  const actor = { workspaceId, userId };
  const [idea, note] = await Promise.allSettled([
    createIdea(actor, SAMPLE_CARD, { source: "manual" }),
    createNotification({
      userId,
      workspaceId,
      type: "idea_ready",
      title: "Your partner is ready",
      message:
        "Describe an idea in a sentence. There's an example card on your Ideas board to show what you'll get.",
      metadata: { href: "/chat" },
    }),
  ]);
  for (const [what, result] of [
    ["example idea", idea],
    ["welcome notification", note],
  ] as const) {
    if (result.status === "rejected") {
      log.error(`Bootstrapping the ${what} failed`, {
        workspaceId,
        error:
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason),
      });
    }
  }
}
