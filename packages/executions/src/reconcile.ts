/**
 * Finishing an execution the happy path did not: the repair the
 * maintenance sweep runs on a row that is still `running` or
 * `settling` long after it should have ended.
 */

import { db } from "@intelligo-dev/core/db";
import { createLogger } from "@intelligo-dev/core/logger";
import { money } from "@intelligo-dev/core/money";
import { recordAuditEvent } from "@intelligo-dev/audit";
import { and, eq } from "drizzle-orm";

import { executions } from "./db/schema";
import type { ExecutionPorts } from "./ports";
import { PROVIDER_CURRENCY } from "./pricing";
import { payerOf, type ExecutionStatus, type ReconcileResult } from "./run";

const log = createLogger("Executions");

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `reconcile()` over the ports an instance was created with. */
export function createReconcile(ports: ExecutionPorts) {
  /**
   * Finish an execution the happy path did not.
   *
   * `settling` has two readings — the charge never happened, or it
   * committed and the process died before the final flip — and only
   * the ledger can tell them apart, so the `findSettlement` port is
   * asked first. A charge that exists is confirmed onto the row; one
   * that does not is re-run from the usage the claim recorded. A
   * `running` row older than `abandonRunningAfterMs` (the stream died
   * without reaching complete()/fail()) is settled from the usage its
   * `progress()` recorded, or, with none recorded, failed and its hold
   * released; without that option `running` rows are left alone.
   *
   * Every transition is the same compare-and-swap the lifecycle uses,
   * so a reconcile racing a late complete()/fail() cannot double
   * charge or double release.
   */
  async function reconcile(
    executionId: string,
    options: { abandonRunningAfterMs?: number } = {}
  ): Promise<ReconcileResult> {
    /**
     * A `settling` row this call could not finish is marked as heard
     * from now. The sweep takes the longest-silent rows first, so a
     * row whose settlement fails every time goes to the back and the
     * rows behind it are reached.
     */
    const defer = () =>
      db
        .update(executions)
        .set({ lastProgressAt: new Date() })
        .where(
          and(eq(executions.id, executionId), eq(executions.status, "settling"))
        );
    try {
      const result = await reconcileOnce(executionId, options);
      if (result.action === "noop" && result.status === "settling") {
        await defer();
      }
      return result;
    } catch (error) {
      await Promise.resolve(defer()).catch(() => undefined);
      throw error;
    }
  }

  async function reconcileOnce(
    executionId: string,
    options: { abandonRunningAfterMs?: number }
  ): Promise<ReconcileResult> {
    const rows = await db
      .select()
      .from(executions)
      .where(eq(executions.id, executionId))
      .limit(1);
    const row = rows[0];
    if (!row) return { action: "noop", status: "missing" };

    const finish = (fields: Record<string, unknown>) => {
      const finishedAt = new Date();
      return {
        finishedAt,
        durationMs: finishedAt.getTime() - row.startedAt.getTime(),
        ...fields,
      };
    };
    const cas = async (
      from: ExecutionStatus,
      to: ExecutionStatus,
      fields: Record<string, unknown>
    ) => {
      const updated = await db
        .update(executions)
        .set({ status: to, ...fields })
        .where(and(eq(executions.id, executionId), eq(executions.status, from)))
        .returning();
      return updated.length > 0;
    };
    const audit = (how: string, extra: Record<string, unknown> = {}) =>
      recordAuditEvent({
        workspaceId: row.workspaceId,
        actorId: null,
        actorKind: "system",
        action: "execution.reconciled",
        resourceKind: "execution",
        resourceId: executionId,
        metadata: { requestId: row.requestId, how, ...extra },
      });

    /**
     * Charge the usage on the row and mark it succeeded, at the cache
     * rates the run earned: its cache counts are on the row too.
     */
    const settleFromRow = async (how: string) => {
      const settled = await ports.settleUsage!({
        workspaceId: row.workspaceId,
        userId: row.userId,
        requestId: row.requestId,
        capability: row.capability,
        billTo: payerOf(row.billTo),
        model: row.model ?? undefined,
        inputTokens: row.inputTokens ?? 0,
        outputTokens: row.outputTokens ?? 0,
        totalTokens: row.totalTokens ?? 0,
        cacheReadTokens: row.cacheReadTokens ?? undefined,
        cacheWriteTokens: row.cacheWriteTokens ?? undefined,
        // Admission's pool choice is not on the row; a settlement port
        // takes the pools in its own order rather than trusting this.
        usingTrialCredits: false,
        metadata: row.metadata ?? undefined,
        price:
          row.priceMicros !== null && row.currency
            ? money(row.priceMicros, row.currency)
            : undefined,
        providerCost:
          row.providerCostMicros != null
            ? money(row.providerCostMicros, PROVIDER_CURRENCY)
            : undefined,
      });
      const charged = settled?.charged;
      await cas(
        "settling",
        "succeeded",
        finish({
          chargedMicros: charged?.amount ?? null,
          ...(charged ? { currency: charged.currency } : {}),
        })
      );
      await audit(how, { charged });
      return { action: "settled" as const, charged };
    };

    if (row.status === "running") {
      const cutoff = options.abandonRunningAfterMs;
      if (
        cutoff === undefined ||
        // A long run that still reports its steps is alive, however
        // long ago it started.
        Date.now() - (row.lastProgressAt ?? row.startedAt).getTime() < cutoff
      ) {
        return { action: "noop", status: "running" };
      }
      // A run that recorded its progress (`progress()`) spent those
      // tokens before it died: they are charged, not released.
      if (ports.settleUsage && (row.totalTokens ?? 0) > 0) {
        const claimed = await cas("running", "settling", {});
        if (!claimed) return { action: "noop", status: "running" };
        return settleFromRow("abandoned_settled");
      }
      const moved = await cas(
        "running",
        "failed",
        finish({ errorMessage: "abandoned: no completion within the cutoff" })
      );
      if (!moved) return { action: "noop", status: "running" };
      if (ports.releaseHold) {
        try {
          await ports.releaseHold({
            workspaceId: row.workspaceId,
            requestId: row.requestId,
          });
        } catch (releaseError) {
          log.warn("Hold release failed during reconcile", {
            executionId,
            error: errorMessage(releaseError),
          });
        }
      }
      await audit("abandoned");
      return { action: "abandoned" };
    }

    if (row.status !== "settling") {
      return { action: "noop", status: row.status as ExecutionStatus };
    }

    if (!ports.findSettlement) {
      // Without a way to ask the ledger, re-running settlement could
      // charge a second time. Refuse to guess.
      return {
        action: "noop",
        status: "settling",
        reason:
          "no findSettlement port bound; cannot tell whether the charge exists",
      };
    }

    const existing = await ports.findSettlement({
      workspaceId: row.workspaceId,
      requestId: row.requestId,
    });

    if (existing) {
      const moved = await cas(
        "settling",
        "succeeded",
        finish({
          chargedMicros: existing.charged?.amount ?? null,
          ...(existing.charged ? { currency: existing.charged.currency } : {}),
        })
      );
      if (moved) {
        await audit("confirmed", { charged: existing.charged });
      }
      return { action: "confirmed", charged: existing.charged };
    }

    if (!ports.settleUsage || row.totalTokens === null) {
      return {
        action: "noop",
        status: "settling",
        reason: "no usage recorded on the row to settle from",
      };
    }

    return settleFromRow("settled");
  }

  return reconcile;
}
