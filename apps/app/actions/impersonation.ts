"use server";

/**
 * Ends an impersonation from inside the app. The session a platform
 * admin holds while acting as a user is that user's, so nothing here
 * can ask for a platform admin: `stopImpersonation` takes its authority
 * from the session's own `impersonatedBy` stamp, records the end in the
 * audit trail under the admin it names, and restores their session.
 */

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";

import { stopImpersonation } from "@intelligo-dev/admin";
import { getAuthSession } from "@intelligo-dev/auth";
import { createLogger } from "@intelligo-dev/core/logger";

import { redirect } from "@/i18n/navigation";
import { composeIntelligo } from "@/lib/intelligo";

const log = createLogger("Shell");

export async function stopImpersonationAction(): Promise<void> {
  composeIntelligo();
  try {
    const current = await getAuthSession();
    if (!current) return;
    // Refuses a session that is not an impersonated one.
    await stopImpersonation({ targetUserId: current.user.id });
  } catch (error) {
    // Most often a session that is not an impersonated one: a refusal,
    // not a fault.
    log.warn("Did not stop an impersonation", { error });
    return;
  }
  // Every layout read the session that just ended.
  revalidatePath("/", "layout");
  redirect({ href: "/dashboard", locale: await getLocale() });
}
