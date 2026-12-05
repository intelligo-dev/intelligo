"use client";

/**
 * The summaries page's working part: the form and the list under it.
 *
 * The list is the server's: it is read again after a summary is started
 * and every two seconds while one waits or runs, and not at all once
 * every job has ended. Leaving the page stops the reading and changes
 * nothing about the work, which runs in the background; coming back
 * shows where it got to.
 *
 * A hidden tab is not read for, and a list that cannot be read three
 * times running stops asking and says so, with a button to ask again.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { listSummaries, type SummaryItem } from "@/actions/summaries";
import { Button } from "@/components/ui/button";

import { SummaryForm } from "./summary-form";
import { SummaryList } from "./summary-list";

/** How often the list is read while a summary is unfinished. */
const POLL_MS = 2_000;

/** How many reads in a row may fail before the page stops asking. */
const MAX_FAILED_READS = 3;

function unfinished(items: SummaryItem[]): boolean {
  return items.some(
    (item) => item.status === "pending" || item.status === "running"
  );
}

export function SummariesPanel({ initial }: { initial: SummaryItem[] }) {
  const t = useTranslations("summaries");
  const [items, setItems] = useState(initial);
  const [stale, setStale] = useState(false);
  const failedReads = useRef(0);

  const refresh = useCallback(async () => {
    const result = await listSummaries().catch(() => null);
    if (result?.success) {
      failedReads.current = 0;
      setStale(false);
      setItems(result.data);
      return true;
    }
    failedReads.current += 1;
    if (failedReads.current >= MAX_FAILED_READS) setStale(true);
    return false;
  }, []);

  const waiting = unfinished(items);
  useEffect(() => {
    if (!waiting || stale) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, stale, refresh]);

  /** The job just started, shown at once and then read from the server. */
  const handleStarted = useCallback(
    (started: { id: string; title: string }) => {
      setItems((current) =>
        current.some((item) => item.id === started.id)
          ? current
          : [
              {
                id: started.id,
                title: started.title,
                status: "pending",
                refusal: null,
                stage: null,
                documentId: null,
                pages: null,
                charged: null,
                createdAt: new Date().toISOString(),
              },
              ...current,
            ]
      );
      void refresh();
    },
    [refresh]
  );

  function retry() {
    failedReads.current = 0;
    setStale(false);
    void refresh();
  }

  return (
    <div className="space-y-8">
      <SummaryForm onStarted={handleStarted} />
      {stale && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <span>{t("list.stale")}</span>
          <Button variant="outline" size="sm" onClick={retry}>
            {t("list.refresh")}
          </Button>
        </div>
      )}
      <SummaryList items={items} />
    </div>
  );
}
