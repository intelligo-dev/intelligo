import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { requireAdmin } from "@intelligo-dev/admin";

import { ModerationQueue } from "@/components/ideas/moderation-queue";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";
import { composeIntelligo } from "@/lib/intelligo";
import { listModerationQueue } from "@/lib/ideas/service";

export const dynamic = "force-dynamic";

/** Public and reported cards, for a platform admin to feature or hide. */
export default async function ModerationPage() {
  composeIntelligo();
  try {
    await requireAdmin("admin.moderation.viewed");
  } catch {
    notFound();
  }
  const [t, rows] = await Promise.all([
    getTranslations("ideas"),
    listModerationQueue(),
  ]);
  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-8">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle>{t("moderation.title")}</PageHeaderTitle>
          <PageHeaderDescription>
            {t("moderation.description")}
          </PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>
      <ModerationQueue
        rows={rows.map((row) => ({
          ...row,
          hidden: row.hiddenAt !== null,
          updatedAt: row.updatedAt.toISOString(),
        }))}
      />
    </div>
  );
}
