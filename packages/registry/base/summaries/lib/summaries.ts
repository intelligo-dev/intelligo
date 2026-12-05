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
    const source = await getDocument(actor, sourceId);
    const text = source.content ?? "";
    const pages = summaryPages(text);
    const price = summaryPrice(pages);
    const documentId = summaryDocumentId(job.id);

    // An attempt that saved the summary and then lost its job: the
    // work is done and paid for, so it is not done again.
    if (await findDocument(actor, documentId)) {
      return { documentId, pages, charged: price };
    }

    await reportProgress(job, { stage: "writing" satisfies SummaryStage });
    let summary: string;
    try {
      const written = await runWithExecution(
        {
          executions,
          workspaceId: actor.workspaceId,
          userId: actor.userId,
          capability: SUMMARY_CAPABILITY,
          model: CHAT_MODEL_ID,
          // Held when the run begins, charged when it completes,
          // released if the model call throws.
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
          return { text: answer, usage };
        }
      );
      summary = written.text;
    } catch (error) {
      // Not enough credit, or a limit reached. Running it again changes
      // nothing, so the job ends and says why.
      if (error instanceof ExecutionRefusedError) {
        return { refused: error.reasonCode ?? "refused" };
      }
      throw error;
    }

    await reportProgress(job, { stage: "saving" satisfies SummaryStage });
    await saveDocument(actor, {
      id: documentId,
      kind: "text",
      title: summaryTitle,
      content: summary,
    });
    return { documentId, pages, charged: price };
  },
};
