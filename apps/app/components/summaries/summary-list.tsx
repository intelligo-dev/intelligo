"use client";

/**
 * The caller's summaries: waiting, running with the stage the job last
 * reported, written with a link to the document and what it was
 * charged, failed, or refused for lack of credit.
 */

import { useFormatter, useTranslations } from "next-intl";
import { FileText } from "lucide-react";

import type { SummaryItem } from "@/actions/summaries";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/format-money";

/** Status is a muted dot and a word; only a failure carries colour. */
const STATUS_VARIANT: Record<
  SummaryItem["status"],
  "success" | "warning" | "destructive" | "neutral"
> = {
  pending: "neutral",
  running: "warning",
  succeeded: "success",
  failed: "destructive",
  refused: "destructive",
};

export function SummaryList({ items }: { items: SummaryItem[] }) {
  const t = useTranslations("summaries");
  const format = useFormatter();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("list.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <FileText
              aria-hidden="true"
              className="size-6 text-muted-foreground"
            />
            <p className="text-sm font-medium">{t("list.emptyTitle")}</p>
            <p className="text-sm text-muted-foreground">
              {t("list.emptyDescription")}
            </p>
          </div>
        ) : (
          <ul className="divide-y" aria-live="polite">
            {items.map((item) => (
              <li
                key={item.id}
                data-status={item.status}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {format.dateTime(new Date(item.createdAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                    {item.pages !== null && item.charged
                      ? ` · ${t("list.charged", {
                          pages: item.pages,
                          price: formatMoney(format, item.charged),
                        })}`
                      : null}
                  </p>
                  {item.status === "refused" && (
                    <p className="text-xs text-destructive">
                      {t("list.refused")}
                    </p>
                  )}
                  {item.status === "failed" && (
                    <p className="text-xs text-destructive">
                      {t("list.failed")}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusBadge status={STATUS_VARIANT[item.status]} dot>
                    {item.stage
                      ? t(`list.stage.${item.stage}`)
                      : t(`list.status.${item.status}`)}
                  </StatusBadge>
                  {item.documentId && (
                    <Link
                      href={`/artifacts?document=${encodeURIComponent(item.documentId)}`}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      {t("list.open")}
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
