import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireWorkspace } from "@intelligo-dev/auth";

import { DashboardHero } from "@/components/dashboard/dashboard-hero";
import { PromptBar } from "@/components/dashboard/prompt-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { dashboardConfig } from "@/lib/dashboard-config";
import { getResume } from "@/lib/dashboard-data";
import { dashboardPanels } from "@/lib/dashboard-panels";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("meta.title") };
}

export default async function DashboardPage() {
  const { workspace, user } = await requireWorkspace();

  const resume = await getResume(
    { workspaceId: workspace.id, userId: user.id },
    { chatBasePath: dashboardConfig.chatBasePath }
  );

  const scope = { workspaceId: workspace.id, userId: user.id };

  return (
    // With panels the page reads from the top; alone, the hero and the
    // composer sit in the middle of it.
    <div
      className={
        dashboardPanels.length > 0
          ? "flex min-h-full flex-col px-4 py-10"
          : "flex min-h-full flex-col justify-center px-4 py-10"
      }
    >
      <div className="mx-auto w-full max-w-3xl">
        <DashboardHero resume={resume} />
        <PromptBar />
        {dashboardPanels.length > 0 ? (
          <div
            data-slot="dashboard-panels"
            className="mt-10 flex flex-col gap-6"
          >
            {dashboardPanels.map(({ id, Panel }) => (
              <Suspense
                key={id}
                fallback={<Skeleton className="h-28 w-full" />}
              >
                <Panel {...scope} />
              </Suspense>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
