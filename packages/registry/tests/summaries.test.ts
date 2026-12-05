/**
 * The summaries item: what the action queues, what the job holds,
 * charges and saves, and how a job reads on the page. The queue, the
 * documents and the model are stand-ins; the run goes through the real
 * `runWithExecution`, so the price reaches `begin` the way it does in
 * an app.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  begin: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
  getDocument: vi.fn(),
  saveDocument: vi.fn(),
  deleteDocumentVersions: vi.fn(),
  reportProgress: vi.fn(),
  enqueue: vi.fn(),
  drain: vi.fn(),
  listJobs: vi.fn(),
  streamText: vi.fn(),
  runInBackground: vi.fn(),
  requireWorkspace: vi.fn(),
}));

class NotFound extends Error {
  readonly code = "not_found";
}

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: { title?: string }) =>
    values?.title ? `${key}:${values.title}` : key,
}));
vi.mock("ai", () => ({ streamText: mocks.streamText }));
vi.mock("@intelligo-dev/auth", () => ({
  requireWorkspace: mocks.requireWorkspace,
  isAuthGuardError: () => false,
}));
vi.mock("@intelligo-dev/core/documents", () => ({
  getDocument: mocks.getDocument,
  saveDocument: mocks.saveDocument,
  deleteDocumentVersions: mocks.deleteDocumentVersions,
  isDocumentServiceError: (error: unknown) => error instanceof NotFound,
}));
vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
}));
vi.mock("@intelligo-dev/core/request-context", () => ({
  runInBackground: mocks.runInBackground,
}));
vi.mock("@intelligo-dev/jobs", () => ({
  drain: mocks.drain,
  enqueue: mocks.enqueue,
  listJobs: mocks.listJobs,
  reportProgress: mocks.reportProgress,
}));
vi.mock("@/lib/billing-config", () => ({ CURRENCY: "USD" }));
vi.mock("@/lib/chat-model", () => ({
  CHAT_MODEL_ID: "google/gemini-2.5-flash",
  getChatModel: () => ({}),
}));
vi.mock("@/lib/intelligo", () => ({
  composeIntelligo: vi.fn(),
  executions: { begin: mocks.begin },
}));
vi.mock(
  "@/lib/summary-config",
  async () => await import("../base/summaries/lib/summary-config")
);
vi.mock(
  "@/lib/summaries",
  async () => await import("../base/summaries/lib/summaries")
);

const { SUMMARY_KIND, summaryHandlers, summaryDocumentId } =
  await import("../base/summaries/lib/summaries");
const { SUMMARY_MAX_CHARS, SUMMARY_PAGE_CHARS } =
  await import("../base/summaries/lib/summary-config");
const { listSummaries, startSummary } =
  await import("../base/summaries/actions");

const handler = summaryHandlers[SUMMARY_KIND]!;
const signal = new AbortController().signal;

type JobRow = Parameters<typeof handler>[0];

function job(fields: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1",
    kind: SUMMARY_KIND,
    workspaceId: "w-1",
    userId: "u-1",
    payload: { sourceId: "src-1", title: "Report", summaryTitle: "S: Report" },
    status: "running",
    attempts: 1,
    maxAttempts: 2,
    runAt: new Date(),
    startedAt: new Date(),
    finishedAt: null,
    lastError: null,
    createdAt: new Date("2026-12-05T10:00:00Z"),
    dedupeKey: null,
    progress: null,
    result: null,
    ...fields,
  };
}

/** A stored text of that many pages, and no summary saved yet. */
function storedText(pages: number) {
  mocks.getDocument.mockImplementation(async (_actor: unknown, id: string) => {
    if (id === "src-1") {
      return { id, content: "x".repeat(pages * SUMMARY_PAGE_CHARS) };
    }
    throw new NotFound("no such document");
  });
}

/** A value that crossed the wire with a type the action does not declare. */
const forged = <T>(value: unknown) => value as T;

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.begin.mockResolvedValue({
    id: "exec-1",
    requestId: "req-1",
    allowed: true,
    usingTrialCredits: false,
    complete: mocks.complete,
    fail: mocks.fail,
  });
  mocks.streamText.mockReturnValue({
    text: Promise.resolve("The summary."),
    totalUsage: Promise.resolve({ inputTokens: 900, outputTokens: 40 }),
  });
  mocks.reportProgress.mockResolvedValue(true);
  mocks.deleteDocumentVersions.mockResolvedValue([]);
  mocks.requireWorkspace.mockResolvedValue({
    workspace: { id: "w-1" },
    user: { id: "u-1" },
  });
  mocks.enqueue.mockResolvedValue("job-1");
  mocks.drain.mockResolvedValue({ claimed: 1 });
  storedText(3);
});

describe("the summary job", () => {
  it("holds the text's price in pages, saves the summary under the job's id and says what it charged", async () => {
    const result = await handler(job(), signal);

    const price = { amount: 60_000, currency: "USD" };
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "w-1",
        userId: "u-1",
        capability: "summary.write",
        price,
      })
    );
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(mocks.saveDocument).toHaveBeenCalledWith(
      { workspaceId: "w-1", userId: "u-1" },
      {
        id: summaryDocumentId("job-1"),
        kind: "text",
        title: "S: Report",
        content: "The summary.",
      }
    );
    expect(result).toEqual({
      documentId: "summary-job-1",
      pages: 3,
      charged: price,
    });
  });

  it("reports each stage as it reaches it", async () => {
    await handler(job(), signal);

    expect(mocks.reportProgress.mock.calls.map(([, at]) => at)).toEqual([
      { stage: "reading" },
      { stage: "writing" },
      { stage: "saving" },
    ]);
  });

  it("ends without writing when the workspace cannot pay, and says so in its result", async () => {
    mocks.begin.mockResolvedValue({
      id: "exec-1",
      requestId: "req-1",
      allowed: false,
      code: "insufficient_credits",
      usingTrialCredits: false,
      complete: mocks.complete,
      fail: mocks.fail,
    });

    const result = await handler(job(), signal);

    expect(result).toEqual({ refused: "insufficient_credits" });
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.saveDocument).not.toHaveBeenCalled();
  });

  it("does not run or charge again when an earlier attempt saved the summary", async () => {
    mocks.getDocument.mockResolvedValue({
      content: "x".repeat(SUMMARY_PAGE_CHARS),
    });

    const result = await handler(job({ attempts: 2 }), signal);

    expect(mocks.begin).not.toHaveBeenCalled();
    expect(mocks.saveDocument).not.toHaveBeenCalled();
    expect(result).toMatchObject({ documentId: "summary-job-1", pages: 1 });
  });

  it("fails the run and saves nothing when the model call throws", async () => {
    mocks.streamText.mockReturnValue({
      text: Promise.reject(new Error("provider down")),
      totalUsage: Promise.resolve({}),
    });

    await expect(handler(job(), signal)).rejects.toThrow("provider down");

    expect(mocks.fail).toHaveBeenCalledTimes(1);
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.saveDocument).not.toHaveBeenCalled();
  });

  it("fails the run, so nothing is charged, when the summary cannot be saved", async () => {
    mocks.saveDocument.mockRejectedValue(new Error("pg: pool timeout"));

    await expect(handler(job(), signal)).rejects.toThrow("pool timeout");

    expect(mocks.fail).toHaveBeenCalledTimes(1);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("leaves a refusal that decided nothing to the next attempt", async () => {
    mocks.begin.mockResolvedValue({
      id: "exec-1",
      requestId: "req-1",
      allowed: false,
      code: "workspace_busy",
      usingTrialCredits: false,
      complete: mocks.complete,
      fail: mocks.fail,
    });

    await expect(handler(job(), signal)).rejects.toThrow();
  });

  it("ends, and says the text is gone, when the stored text was deleted", async () => {
    mocks.getDocument.mockRejectedValue(new NotFound("no such document"));

    expect(await handler(job(), signal)).toEqual({ refused: "source_missing" });
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it("removes the stored text once the summary is saved", async () => {
    await handler(job(), signal);

    expect(mocks.deleteDocumentVersions).toHaveBeenCalledWith(
      { workspaceId: "w-1", userId: "u-1" },
      "src-1",
      expect.any(String)
    );
    const [, , since] = mocks.deleteDocumentVersions.mock.calls[0]!;
    expect(new Date(since as string).getTime()).toBeLessThan(
      new Date("2026-12-05T10:00:00Z").getTime()
    );
  });

  it("keeps the summary when the stored text cannot be removed", async () => {
    mocks.deleteDocumentVersions.mockRejectedValue(new Error("pg: down"));

    expect(await handler(job(), signal)).toMatchObject({
      documentId: "summary-job-1",
    });
  });

  it("answers from the saved summary when its text is already gone", async () => {
    mocks.getDocument.mockImplementation(
      async (_actor: unknown, id: string) => {
        if (id === "summary-job-1") return { id, content: "The summary." };
        throw new NotFound("no such document");
      }
    );

    expect(await handler(job({ attempts: 2 }), signal)).toEqual({
      documentId: "summary-job-1",
    });
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it("refuses a job that does not say whose it is", async () => {
    await expect(handler(job({ userId: null }), signal)).rejects.toThrow(
      /the person who asked/
    );
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });
});

describe("starting a summary", () => {
  it("stores the text, queues the job for the caller and runs the first attempt in the background", async () => {
    const result = await startSummary({ title: " Report ", text: " Body. " });

    expect(result).toEqual({ success: true, data: { id: "job-1" } });
    const [actor, source] = mocks.saveDocument.mock.calls[0]!;
    expect(actor).toEqual({ workspaceId: "w-1", userId: "u-1" });
    expect(source).toMatchObject({
      kind: "text",
      title: "Report",
      content: "Body.",
    });
    expect(mocks.enqueue).toHaveBeenCalledWith({
      kind: SUMMARY_KIND,
      workspaceId: "w-1",
      userId: "u-1",
      maxAttempts: 2,
      payload: {
        sourceId: source.id,
        title: "Report",
        summaryTitle: "summaryTitle:Report",
      },
    });
    // Until none is due, so an older job waiting for its second attempt
    // does not take the place of the one just queued.
    expect(mocks.drain).toHaveBeenCalledWith(summaryHandlers, {
      kinds: [SUMMARY_KIND],
      untilEmpty: true,
      deadlineMs: 10_000,
    });
    expect(mocks.runInBackground).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a value that is not an object",
      forged<{ title: string; text: string }>(7),
      "actions.invalidTitle",
    ],
    [
      "a title that is not text",
      { title: forged<string>({}), text: "Body" },
      "actions.invalidTitle",
    ],
    ["no title", { title: "  ", text: "Body" }, "actions.invalidTitle"],
    ["no text", { title: "Report", text: " " }, "actions.emptyText"],
    [
      "a text over the limit",
      { title: "Report", text: "x".repeat(SUMMARY_MAX_CHARS + 1) },
      "actions.textTooLong",
    ],
  ])("stores and queues nothing for %s", async (_name, input, error) => {
    expect(await startSummary(input)).toEqual({ success: false, error });
    expect(mocks.saveDocument).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("answers with a generic message when the caller has no workspace", async () => {
    mocks.requireWorkspace.mockRejectedValue(
      new Error("pg: connection refused")
    );

    expect(await startSummary({ title: "Report", text: "Body" })).toEqual({
      success: false,
      error: "actions.genericError",
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe("listing summaries", () => {
  it("asks for the caller's own jobs of this kind, in their workspace", async () => {
    mocks.listJobs.mockResolvedValue([]);

    await listSummaries();

    expect(mocks.listJobs).toHaveBeenCalledWith({
      workspaceId: "w-1",
      userId: "u-1",
      kinds: [SUMMARY_KIND],
      limit: 30,
    });
  });

  it("reads a job as waiting, at a stage, written, refused or failed", async () => {
    const charged = { amount: 20_000, currency: "USD" };
    mocks.listJobs.mockResolvedValue([
      job({ id: "a", status: "pending", startedAt: null }),
      job({ id: "b", progress: { stage: "writing" } }),
      job({
        id: "c",
        status: "succeeded",
        progress: { stage: "saving" },
        result: { documentId: "summary-c", pages: 1, charged },
      }),
      job({
        id: "d",
        status: "succeeded",
        result: { refused: "insufficient_credits" },
      }),
      job({ id: "e", status: "failed", lastError: "pg: secret host" }),
      job({
        id: "f",
        status: "succeeded",
        result: { refused: "spend_cap_reached" },
      }),
      job({
        id: "g",
        status: "succeeded",
        result: { refused: "source_missing" },
      }),
    ]);

    const result = await listSummaries();

    expect(result.success && result.data).toEqual([
      expect.objectContaining({ id: "a", status: "pending", stage: null }),
      expect.objectContaining({ id: "b", status: "running", stage: "writing" }),
      expect.objectContaining({
        id: "c",
        status: "succeeded",
        stage: null,
        documentId: "summary-c",
        pages: 1,
        charged,
      }),
      expect.objectContaining({
        id: "d",
        status: "refused",
        refusal: "credit",
        documentId: null,
      }),
      expect.objectContaining({ id: "e", status: "failed", charged: null }),
      // The deployment's limit is not the workspace's balance.
      expect.objectContaining({
        id: "f",
        status: "refused",
        refusal: "unavailable",
      }),
      expect.objectContaining({
        id: "g",
        status: "refused",
        refusal: "source_missing",
      }),
    ]);
    expect(JSON.stringify(result)).not.toContain("secret host");
  });
});
