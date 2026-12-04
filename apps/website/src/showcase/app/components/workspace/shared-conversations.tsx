"use client";

/**
 * The conversations this workspace has shared, for its owner: who
 * shared each and when it last changed, with a button that takes its
 * link back. The link itself is not shown; this is for closing links,
 * not for opening them.
 */

import { useTransition } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { toast } from "sonner";

import { revokeSharedConversation } from "@showcase/actions/workspace";
import { Button } from "@showcase/components/ui/button";
import { useRouter } from "@showcase/i18n/navigation";

export interface SharedConversationItem {
  id: string;
  title: string | null;
  updatedAt: string;
  sharedBy: string | null;
}

export function SharedConversations({
  conversations,
}: {
  conversations: SharedConversationItem[];
}) {
  const t = useTranslations("workspace-settings");
  const format = useFormatter();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function revoke(id: string) {
    startTransition(async () => {
      const result = await revokeSharedConversation(id);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success(t("shared.revoked"));
      router.refresh();
    });
  }

  return (
    <ul className="divide-y rounded-md border">
      {conversations.map((conversation) => (
        <li
          key={conversation.id}
          className="flex flex-wrap items-center justify-between gap-3 p-4"
        >
          <div className="min-w-0 space-y-1">
            <p className="truncate text-sm font-medium">
              {conversation.title || t("shared.untitled")}
            </p>
            <p className="text-sm text-muted-foreground">
              {[
                conversation.sharedBy &&
                  t("shared.by", { name: conversation.sharedBy }),
                format.dateTime(new Date(conversation.updatedAt), {
                  dateStyle: "medium",
                }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => revoke(conversation.id)}
          >
            {t("shared.revoke")}
          </Button>
        </li>
      ))}
    </ul>
  );
}
