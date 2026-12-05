import "server-only";

/**
 * The job that writes a summary: read the text, hold its price, ask the
 * model, save the result as a document, and say what was charged.
 *
 * It is the pattern for work that is not a conversation. The page
 * enqueues a job with the person who asked; this handler runs it in the
 * background, reports where it is, and returns the id of what it made.
 * The page reads the job back (`listJobs`) and never waits on it.
 *
 * Add `summaryHandlers` to the map your drain route runs
 * (`lib/job-handlers.ts`, from `intelligo add jobs`), so a job whose
 * first attempt failed is run again on the schedule:
 *
 *   export const handlers: Record<string, JobHandler> = {
 *     ...summaryHandlers,
 *   };
 */

import { streamText } from "ai";

import {
  deleteDocumentVersions,
  getDocument,
  isDocumentServiceError,
  saveDocument,
  type DocumentActor,
} from "@intelligo-dev/core/documents";
import { money } from "@intelligo-dev/core/money";
import {
  ExecutionRefusedError,
  runWithExecution,
} from "@intelligo-dev/executions/runner";
import { reportProgress, type JobHandler } from "@intelligo-dev/jobs";

import { CHAT_MODEL_ID, getChatModel } from "@/lib/chat-model";
import { composeIntelligo, executions } from "@/lib/intelligo";
import { summaryPages, summaryPrice } from "@/lib/summary-config";

/** The job kind a summary is queued under. */
export const SUMMARY_KIND = "summary.write";

/** What the run is recorded as on the usage page. */
export const SUMMARY_CAPABILITY = "summary.write";

/** The `refused` a job ends with when its stored text is no longer there. */
export const SOURCE_MISSING = "source_missing";

/**
 * The text is stored just before its job is queued. Every version
 * newer than this long before the job is the text's, and is removed
 * with it.
 */
const SOURCE_SAVED_WITHIN_MS = 60 * 60_000;

/** Where a summary job is, as the handler reports it. */
export type SummaryStage = "reading" | "writing" | "saving";

/** What a summary job carries: the stored text to read and the titles to use. */
export type SummaryPayload = {
  sourceId: string;
  title: string;
  summaryTitle: string;
};

const SUMMARY_SYSTEM = [
  "You summarise a document for someone who has not read it.",
  "Write the summary in the document's own language, as a short opening",
  "paragraph followed by the main points as a list. Use only what the",
  "document says, and say so plainly when it is too short to summarise.",
].join(" ");

/** The summary's document id: one per job, so a second attempt finds the first one's work. */
export function summaryDocumentId(jobId: string): string {
  return `summary-${jobId}`;
}

function payloadOf(payload: Record<string, unknown> | null): SummaryPayload {
  const { sourceId, title, summaryTitle } = payload ?? {};
  if (
    typeof sourceId !== "string" ||
    typeof title !== "string" ||
    typeof summaryTitle !== "string"
  ) {
    throw new Error("A summary job names the text to read and its titles.");
  }
  return { sourceId, title, summaryTitle };
}

async function findDocument(actor: DocumentActor, id: string) {
  try {
    return await getDocument(actor, id);
  } catch (error) {
    if (isDocumentServiceError(error) && error.code === "not_found") {
      return null;
    }
    throw error;
  }
}

export const summaryHandlers: Record<string, JobHandler> = {
  [SUMMARY_KIND]: async (job, signal) => {
    composeIntelligo();
    if (!job.workspaceId || !job.userId) {
      throw new Error(
        "A summary job carries its workspace and the person who asked."
      );
    }
    const { sourceId, summaryTitle } = payloadOf(job.payload);
    const actor = { workspaceId: job.workspaceId, userId: job.userId };

    await reportProgress(job, { stage: "reading" satisfies SummaryStage });
    const documentId = summaryDocumentId(job.id);
    const [source, saved] = await Promise.all([
      findDocument(actor, sourceId),
      findDocument(actor, documentId),
    ]);
    const text = source?.content ?? "";
    const pages = summaryPages(text);
    const price = summaryPrice(pages);

    // An attempt that saved the summary and then lost its job: the
    // work is done, so it is not done or charged again.
    if (saved) {
      return source ? { documentId, pages, charged: price } : { documentId };
    }
    // The text was deleted before the job reached it. Another attempt
    // would find the same, so the job ends and says why.
    if (!source) return { refused: SOURCE_MISSING };

    await reportProgress(job, { stage: "writing" satisfies SummaryStage });
    try {
      await runWithExecution(
        {
          executions,
          workspaceId: actor.workspaceId,
          userId: actor.userId,
          capability: SUMMARY_CAPABILITY,
          model: CHAT_MODEL_ID,
          // Held when the run begins, charged when it completes, and
          // released if the model call or the save throws: the summary
          // is saved inside the run, so one that is not kept is not
          // charged.
          price: money(price.amount, price.currency),
        },
        async () => {
          const stream = streamText({
            model: getChatModel(CHAT_MODEL_ID),
            system: SUMMARY_SYSTEM,
            prompt: text,
            abortSignal: signal,
          });
          const [answer, usage] = await Promise.all([
            stream.text,
            stream.totalUsage,
          ]);
          if (!answer.trim()) throw new Error("The model wrote nothing.");
          await reportProgress(job, {
            stage: "saving" satisfies SummaryStage,
          });
          await saveDocument(actor, {
            id: documentId,
            kind: "text",
            title: summaryTitle,
            content: answer,
          });
          return { usage };
        }
      );
    } catch (error) {
      if (error instanceof ExecutionRefusedError) {
        // The workspace's lock was busy and nothing was decided: the
        // next attempt asks again.
        if (error.reasonCode === "workspace_busy") throw error;
        // Not enough credit, or a limit reached. Running it again
        // changes nothing, so the job ends and says why.
        return { refused: error.reasonCode ?? "refused" };
      }
      throw error;
    }

    // The text has served: left in place it would sit beside its
    // summary on the documents page. A text that cannot be removed is
    // only clutter, so the summary stands either way.
    await deleteDocumentVersions(
      actor,
      sourceId,
      new Date(job.createdAt.getTime() - SOURCE_SAVED_WITHIN_MS).toISOString()
    ).catch(() => undefined);

    return { documentId, pages, charged: price };
  },
};
