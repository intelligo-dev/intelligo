"use client";

/**
 * The summaries page's working part: the form and the list under it.
 *
 * The list is the server's: it is read again after a summary is started
 * and every two seconds while one waits or runs, and not at all once
 * every job has ended. Leaving the page stops the reading and changes
 * nothing about the work, which runs in the background; coming back
 * shows where it got to.
 */

import { useCallback, useEffect, useState } from "react";

import { listSummaries, type SummaryItem } from "@/actions/summaries";

import { SummaryForm } from "./summary-form";
import { SummaryList } from "./summary-list";

/** How often the list is read while a summary is unfinished. */
const POLL_MS = 2_000;

function unfinished(items: SummaryItem[]): boolean {
  return items.some(
    (item) => item.status === "pending" || item.status === "running"
  );
}

export function SummariesPanel({ initial }: { initial: SummaryItem[] }) {
  const [items, setItems] = useState(initial);

  const refresh = useCallback(async () => {
    const result = await listSummaries();
    if (result.success) setItems(result.data);
  }, []);

  const waiting = unfinished(items);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, refresh]);

  return (
    <div className="space-y-8">
      <SummaryForm onStarted={() => void refresh()} />
      <SummaryList items={items} />
    </div>
  );
}
