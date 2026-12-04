/**
 * Usage a run reports after it lost the right to settle: the row was
 * already failed, or already settled by the stale sweep. Nothing is
 * charged for it now, and it is said so, in the log and the audit
 * trail, rather than lost without a trace.
 */

import { db } from "@intelligo-dev/core/db";
import { createLogger } from "@intelligo-dev/core/logger";
import { recordAuditEvent } from "@intelligo-dev/audit";
import { eq } from "drizzle-orm";

import { executions } from "./db/schema";

const log = createLogger("Executions");

export interface LateUsage {
  executionId: string;
  requestId: string;
  workspaceId: string;
  userId?: string | null;
  capability: string;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export async function reportLateUsage(late: LateUsage): Promise<void> {
  if (late.totalTokens <= 0) return;
  const [current] = await db
    .select({
      status: executions.status,
      totalTokens: executions.totalTokens,
    })
    .from(executions)
    .where(eq(executions.id, late.executionId))
    .limit(1);

  const event = {
    workspaceId: late.workspaceId,
    actorId: late.userId ?? null,
    resourceKind: "execution",
    resourceId: late.executionId,
  } as const;
  const about = {
    capability: late.capability,
    requestId: late.requestId,
    model: late.model,
  };

  // The stale sweep took a run that was still going for dead and
  // settled what it had recorded by then; what it spent after is
  // provider cost nobody was charged. Recorded with the difference, so
  // an operator can see it and raise the sweep's cutoff above the
  // longest run.
  const settledTokens = current?.totalTokens ?? 0;
  if (current?.status === "succeeded" && late.totalTokens > settledTokens) {
    log.warn("Usage reported after the execution was reconciled", {
      executionId: late.executionId,
      requestId: late.requestId,
      model: late.model,
      settledTokens,
      reportedTokens: late.totalTokens,
    });
    await recordAuditEvent({
      ...event,
      action: "execution.usage_after_reconcile",
      outcome: "ok",
      metadata: {
        ...about,
        settledTokens,
        reportedTokens: late.totalTokens,
        unchargedTokens: late.totalTokens - settledTokens,
      },
    });
    return;
  }

  // Failed, then heard from: abandoned by the sweep with nothing
  // recorded while it still ran.
  if (current?.status === "failed") {
    log.warn("Usage reported after the execution failed", {
      executionId: late.executionId,
      requestId: late.requestId,
      model: late.model,
      inputTokens: late.inputTokens,
      outputTokens: late.outputTokens,
    });
    await recordAuditEvent({
      ...event,
      action: "execution.usage_after_failure",
      outcome: "failed",
      metadata: {
        ...about,
        inputTokens: late.inputTokens,
        outputTokens: late.outputTokens,
      },
    });
  }
}
