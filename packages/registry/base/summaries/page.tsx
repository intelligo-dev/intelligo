import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { listSummaries } from "@/actions/summaries";
import { SummariesPanel } from "@/components/summaries/summaries-panel";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("summaries");
  return { title: t("page.title") };
}

/**
 * A feature that is not a conversation: a text goes in, a background
 * job summarises it for a price per page, and the result is a document.
 * The page starts the work and lists the caller's own, finished or not.
 *
 * `force-dynamic` because `listSummaries()` reads the session, so a
 * static prerender would fail at build time.
 */
export const dynamic = "force-dynamic";

export default async function SummariesPage() {
  const [t, result] = await Promise.all([
    getTranslations("summaries"),
    listSummaries(),
  ]);

  return (
    <div className="container mx-auto space-y-8 px-4 py-8">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle>{t("page.heading")}</PageHeaderTitle>
          <PageHeaderDescription>{t("page.description")}</PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>

      {result.success ? (
        <SummariesPanel initial={result.data} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("page.unavailableTitle")}</CardTitle>
            <CardDescription>{result.error}</CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}
