import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";

import { requireWorkspace } from "@intelligo-dev/auth";
import {
  getDocument,
  isDocumentServiceError,
} from "@intelligo-dev/core/documents";

import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderTitle,
} from "@/components/ui/page-header";
import { Link } from "@/i18n/navigation";
import { summaryDocumentId } from "@/lib/summaries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("summaries");
  return { title: t("page.title") };
}

/**
 * One written summary, read where it was asked for, so the item needs
 * no other page to show what it made. The document is the caller's own
 * in the active workspace; any other id is not found.
 *
 * `force-dynamic` because it reads the session.
 */
export const dynamic = "force-dynamic";

export default async function SummaryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, t, { workspace, user }] = await Promise.all([
    params,
    getTranslations("summaries"),
    requireWorkspace(),
  ]);

  const summary = await getDocument(
    { workspaceId: workspace.id, userId: user.id },
    summaryDocumentId(id)
  ).catch((error: unknown) => {
    if (isDocumentServiceError(error) && error.code === "not_found") {
      return null;
    }
    throw error;
  });
  if (!summary) notFound();

  return (
    <div className="container mx-auto space-y-8 px-4 py-8">
      <Link
        href="/summaries"
        className={buttonVariants({ variant: "ghost", size: "sm" })}
      >
        <ArrowLeft aria-hidden="true" />
        {t("read.back")}
      </Link>
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle>{summary.title}</PageHeaderTitle>
        </PageHeaderContent>
      </PageHeader>
      <Card>
        <CardContent>
          <p className="text-sm leading-relaxed whitespace-pre-wrap">
            {summary.content}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
