/**
 * A `member` gets a read-only view of the same form; only an owner sees
 * the danger zone, and the conversations the workspace has shared.
 */

import { getFormatter, getTranslations } from "next-intl/server";

import { requireWorkspace } from "@intelligo-dev/auth";
import { listSharedConversations } from "@intelligo-dev/core/conversations";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SharedConversations } from "@/components/workspace/shared-conversations";
import { WorkspaceSettingsForm } from "@/components/workspace/workspace-settings-form";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";

export default async function WorkspaceSettingsPage() {
  const t = await getTranslations("workspace-settings");
  const format = await getFormatter();
  const { workspace, membership } = await requireWorkspace();

  const canEdit = membership.role === "owner" || membership.role === "admin";
  const isOwner = membership.role === "owner";
  // What the workspace has shared, for the one who answers for it. A
  // workspace that has shared nothing shows no card.
  const shared = isOwner ? await listSharedConversations(workspace.id) : [];

  return (
    <div className="space-y-6">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle level={2}>{t("page.title")}</PageHeaderTitle>
          <PageHeaderDescription>{t("page.description")}</PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>

      <WorkspaceSettingsForm
        workspace={workspace}
        canEdit={canEdit}
        isOwner={isOwner}
      />

      {shared.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("shared.title")}</CardTitle>
            <CardDescription>{t("shared.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <SharedConversations
              conversations={shared.map((conversation) => ({
                id: conversation.id,
                title: conversation.title,
                // Written here, once: on the browser's clock and zone
                // the same date can read as another day.
                updated: format.dateTime(conversation.updatedAt, {
                  dateStyle: "medium",
                }),
                sharedBy:
                  conversation.sharedBy.name || conversation.sharedBy.email,
              }))}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
