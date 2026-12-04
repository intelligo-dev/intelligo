"use client";

/**
 * Where the account is signed in: this browser first, then the others,
 * each with a button that ends it, and one that ends them all. Ending a
 * session signs that browser out the next time it asks for anything.
 */

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { revokeOtherSessions, revokeSession } from "@/actions/security";
import { Button } from "@/components/ui/button";
import { describeUserAgent } from "@/lib/user-agent";
import { useRouter } from "@/i18n/navigation";

/**
 * A session as the list shows it. The two times arrive as text the
 * server wrote: formatted here they would be written once on the
 * server's clock and zone and again on the browser's, and the page
 * would not match itself.
 */
export interface SessionListItem {
  id: string;
  current: boolean;
  /** When it was last active, relative to now: "2 hours ago". */
  lastActive: string;
  /** The day it signed in. */
  signedIn: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export function SessionList({ sessions }: { sessions: SessionListItem[] }) {
  const t = useTranslations("security-settings");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const others = sessions.filter((session) => !session.current);

  function run(
    action: () => Promise<{ success: boolean; error?: string }>,
    done: string
  ) {
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        toast.error(result.error ?? t("errors.somethingWentWrong"));
        return;
      }
      toast.success(done);
      router.refresh();
    });
  }

  function device(session: SessionListItem): string {
    const { browser, system } = describeUserAgent(session.userAgent);
    if (browser && system) {
      return t("sessions.browserOnSystem", { browser, system });
    }
    return browser ?? system ?? t("sessions.unknownDevice");
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-md border">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0 space-y-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span>{device(session)}</span>
                {session.current && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                    {t("sessions.current")}
                  </span>
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {[
                  session.ipAddress,
                  t("sessions.lastActive", { when: session.lastActive }),
                  t("sessions.signedIn", { date: session.signedIn }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {!session.current && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(() => revokeSession(session.id), t("sessions.ended"))
                }
              >
                {t("sessions.end")}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {others.length > 0 ? (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => run(revokeOtherSessions, t("sessions.endedOthers"))}
        >
          {t("sessions.endOthers")}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("sessions.onlyThis")}
        </p>
      )}
    </div>
  );
}
