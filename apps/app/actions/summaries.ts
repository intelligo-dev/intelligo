"use server";

/**
 * Summary actions: start one, and list the caller's own.
 *
 * Starting stores the text as a document, queues a job for the person
 * who asked, and returns at once; the job is run in the background and
 * the page reads it back with `listSummaries`. Nothing here waits for
 * the model.
 *
 * Error fallbacks are translated and generic: a thrown `Error#message`
 * can carry internals (SQL, hostnames).
 */

import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { isAuthGuardError, requireWorkspace } from "@intelligo-dev/auth";
import { saveDocument } from "@intelligo-dev/core/documents";
import { createLogger } from "@intelligo-dev/core/logger";
import { runInBackground } from "@intelligo-dev/core/request-context";
import { drain, enqueue, listJobs, type Job } from "@intelligo-dev/jobs";
import type { ActionResult as BaseActionResult } from "@intelligo-dev/next";

import type { MoneyLike } from "@/lib/format-money";
import { composeIntelligo } from "@/lib/intelligo";
import {
  SOURCE_MISSING,
  SUMMARY_KIND,
  summaryHandlers,
  type SummaryPayload,
  type SummaryStage,
} from "@/lib/summaries";
import {
  SUMMARY_MAX_CHARS,
  SUMMARY_TITLE_MAX_CHARS,
} from "@/lib/summary-config";

export type ActionResult<T> = BaseActionResult<T>;

/**
 * A summary as the page shows it. `refused` is a job that ended without
 * writing anything, and `refusal` is why: the workspace could not pay,
 * the service could not take the work on, or the text was deleted
 * before the job reached it.
 */
export type SummaryItem = {
  id: string;
  title: string;
  status: "pending" | "running" | "succeeded" | "failed" | "refused";
  refusal: "credit" | "unavailable" | "source_missing" | null;
  /** Where a running job is; null before it starts and once it ends. */
  stage: SummaryStage | null;
  /** The summary's document, once it is written. */
  documentId: string | null;
  pages: number | null;
  /** What the summary was charged, in micros with its currency. */
  charged: MoneyLike | null;
  createdAt: string; // ISO
};

const log = createLogger("summaries");

/** How many summaries the page lists. */
const LIST_LIMIT = 30;

/** How long the background run after a start keeps claiming due summaries. */
const FIRST_ATTEMPT_CLAIM_MS = 10_000;

/** The refusals that mean the workspace has too little credit. */
const CREDIT_REFUSALS = new Set(["insufficient_credits", "allowance_depleted"]);

function refusalOf(job: Job): SummaryItem["refusal"] {
  const code = job.status === "succeeded" ? job.result?.refused : undefined;
  if (!code) return null;
  if (code === SOURCE_MISSING) return "source_missing";
  return typeof code === "string" && CREDIT_REFUSALS.has(code)
    ? "credit"
    : "unavailable";
}

const startSummarySchema = z.object({
  title: z.string().trim().min(1).max(SUMMARY_TITLE_MAX_CHARS),
  text: z.string().trim().min(1).max(SUMMARY_MAX_CHARS),
});

const STAGES: readonly SummaryStage[] = ["reading", "writing", "saving"];

function stageOf(job: Job): SummaryStage | null {
  if (job.status !== "running") return null;
  const stage = job.progress?.stage;
  return STAGES.find((known) => known === stage) ?? null;
}

function chargedOf(result: Record<string, unknown> | null): MoneyLike | null {
  const charged = result?.charged as Partial<MoneyLike> | undefined;
  return typeof charged?.amount === "number" &&
    typeof charged.currency === "string"
    ? { amount: charged.amount, currency: charged.currency }
    : null;
}

function statusOf(job: Job): SummaryItem["status"] {
  if (job.status === "succeeded" && job.result?.refused) return "refused";
  if (job.status === "pending" || job.status === "running") return job.status;
  return job.status === "succeeded" ? "succeeded" : "failed";
}

function toItem(job: Job): SummaryItem {
  const { result } = job;
  return {
    id: job.id,
    title: typeof job.payload?.title === "string" ? job.payload.title : "",
    status: statusOf(job),
    refusal: refusalOf(job),
    stage: stageOf(job),
    documentId:
      typeof result?.documentId === "string" ? result.documentId : null,
    pages: typeof result?.pages === "number" ? result.pages : null,
    charged: chargedOf(result),
    createdAt: job.createdAt.toISOString(),
  };
}

/**
 * Stores the text and queues its summary for the caller. Returns the
 * job's id as soon as it is queued.
 */
export async function startSummary(input: {
  title: string;
  text: string;
}): Promise<ActionResult<{ id: string }>> {
  const parsed = startSummarySchema.safeParse(input);
  const t = await getTranslations("summaries");
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key =
      issue?.path[0] !== "text"
        ? "actions.invalidTitle"
        : issue.code === "too_big"
          ? "actions.textTooLong"
          : "actions.emptyText";
    return { success: false, error: t(key) };
  }
  const { title, text } = parsed.data;

  try {
    const { workspace, user } = await requireWorkspace();
    composeIntelligo();

    const sourceId = `summary-source-${crypto.randomUUID()}`;
    await saveDocument(
      { workspaceId: workspace.id, userId: user.id },
      { id: sourceId, kind: "text", title, content: text }
    );
    const payload: SummaryPayload = {
      sourceId,
      title,
      summaryTitle: t("summaryTitle", { title }),
    };
    const id = await enqueue({
      kind: SUMMARY_KIND,
      workspaceId: workspace.id,
      userId: user.id,
      payload,
      maxAttempts: 2,
    });

    // The first attempt now, after the response, not at the next
    // scheduled drain. The queue hands out the oldest due job first,
    // so this drains until none is due: an older summary waiting for
    // its second attempt does not take this one's place. One that
    // fails waits for the drain route.
    runInBackground(
      drain(summaryHandlers, {
        kinds: [SUMMARY_KIND],
        untilEmpty: true,
        deadlineMs: FIRST_ATTEMPT_CLAIM_MS,
      }).catch((error: unknown) => {
        log.error("Running a queued summary failed", { error });
      })
    );

    return { success: true, data: { id } };
  } catch (error) {
    if (!isAuthGuardError(error)) {
      log.error("Starting a summary failed", { error });
    }
    return { success: false, error: t("actions.genericError") };
  }
}

/** The caller's own summaries in the active workspace, newest first. */
export async function listSummaries(): Promise<ActionResult<SummaryItem[]>> {
  try {
    const { workspace, user } = await requireWorkspace();
    const jobs = await listJobs({
      workspaceId: workspace.id,
      userId: user.id,
      kinds: [SUMMARY_KIND],
      limit: LIST_LIMIT,
    });
    return { success: true, data: jobs.map(toItem) };
  } catch (error) {
    if (!isAuthGuardError(error)) {
      log.error("Listing summaries failed", { error });
    }
    const t = await getTranslations("summaries");
    return { success: false, error: t("actions.genericError") };
  }
}
