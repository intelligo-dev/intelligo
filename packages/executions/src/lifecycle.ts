/**
 * Execution lifecycle — the SaaS boundary around a native AI run.
 *
 *   const run = await executions.begin({ workspaceId, userId, capability });
 *   if (!run.allowed) return refuse(run.reason);
 *   try {
 *     const result = await supportAgent.generate(messages); // native
 *     await run.complete({ usage: result.usage, model: result.model });
 *     return result;
 *   } catch (error) {
 *     await run.fail({ error });
 *     throw error;
 *   }
 *
 * The handle knows nothing about agents, tools, messages, or streams —
 * only actor, workspace, capability, entitlement, status, usage, cost,
 * credits, and audit.
 *
 * Every terminal transition is idempotent: calling complete() twice, or
 * fail() after complete(), leaves the first outcome in place. Streaming
 * routes have several plausible finish paths (usage resolved, client
 * abort, error) and must be able to fire whichever arrives first
 * without racing.
 */

import { db } from "@intelligo-dev/core/db";
import { createLogger } from "@intelligo-dev/core/logger";
import type { Money } from "@intelligo-dev/core/money";
import { recordAuditEvent } from "@intelligo-dev/audit";
import { and, eq } from "drizzle-orm";

import { executions } from "./db/schema";
import {
  isUniqueViolation,
  requestIdTaken,
  SettlementPendingError,
} from "./errors";
import { recordExtendedHold } from "./hold";
import { reportLateUsage } from "./late-usage";
import type { EntitlementDecision, ExecutionPorts } from "./ports";
import { isModelRegistered } from "./pricing";
import { createReconcile } from "./reconcile";
import {
  assertProviderCost,
  measuredSettlement,
  payerOf,
  refusedRun,
  type BeginExecutionInput,
  type CompleteExecutionInput,
  type ExecutionRun,
  type ExecutionStatus,
} from "./run";

const log = createLogger("Executions");

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createExecutions(ports: ExecutionPorts = {}) {
  async function begin(input: BeginExecutionInput): Promise<ExecutionRun> {
    if (input.providerCost && !input.price) {
      throw new Error(
        "providerCost is a fixed-price run's cost; pass it with price, or neither."
      );
    }
    if (input.providerCost) assertProviderCost(input.providerCost);
    const billTo = payerOf(input.billTo);
    const requestId = input.requestId ?? crypto.randomUUID();
    const id = crypto.randomUUID();
    const startedAt = new Date();

    // A fixed price is the whole hold; there is no step to add to it.
    const stepwise = Boolean(
      input.stepwise &&
      ports.checkEntitlement &&
      ports.extendHold &&
      !input.alreadySpent &&
      !input.price
    );

    const decision: EntitlementDecision =
      ports.checkEntitlement && !input.alreadySpent
        ? await ports.checkEntitlement({
            workspaceId: input.workspaceId,
            userId: input.userId,
            capability: input.capability,
            requestId,
            billTo,
            model: input.model,
            workload: stepwise
              ? { ...input.workload, steps: 1 }
              : input.workload,
            price: input.price,
            providerCost: input.providerCost,
          })
        : { allowed: true };

    const row = db.insert(executions).values({
      id,
      workspaceId: input.workspaceId,
      userId: input.userId ?? null,
      capability: input.capability,
      requestId,
      status: decision.allowed ? "running" : "refused",
      model: input.model ?? null,
      reservedMicros: decision.estimated?.amount ?? null,
      priceMicros: input.price?.amount ?? null,
      providerCostMicros: input.providerCost?.amount ?? null,
      billTo: billTo ?? null,
      currency: decision.estimated?.currency ?? input.price?.currency ?? null,
      refusalReason: decision.allowed ? null : (decision.reason ?? "refused"),
      startedAt,
      finishedAt: decision.allowed ? null : startedAt,
      durationMs: decision.allowed ? null : 0,
      metadata: input.metadata ?? null,
    });
    try {
      await row;
    } catch (error) {
      // No row means nothing will ever settle or release the hold
      // entitlement just took (a reused `requestId` hits the unique
      // index here), so give it back before failing.
      if (decision.allowed && ports.releaseHold) {
        await ports
          .releaseHold({ workspaceId: input.workspaceId, requestId })
          .catch((releaseError) =>
            log.warn("Hold release failed after insert error", {
              requestId,
              error: errorMessage(releaseError),
            })
          );
      }
      throw isUniqueViolation(error) ? requestIdTaken(requestId) : error;
    }

    let usingTrialCredits = decision.usingTrialCredits ?? false;

    if (!decision.allowed) {
      await recordAuditEvent({
        workspaceId: input.workspaceId,
        actorId: input.userId ?? null,
        action: "execution.refused",
        resourceKind: "execution",
        resourceId: id,
        outcome: "failed",
        metadata: {
          capability: input.capability,
          requestId,
          code: decision.code,
          reason: decision.reason,
        },
      });

      return refusedRun({ id, requestId, usingTrialCredits }, decision);
    }

    /**
     * Compare-and-swap the row's status. Returns false when another
     * path already moved it, so the caller can skip the side effects
     * that belong to the transition it lost.
     */
    async function transition(
      from: ExecutionStatus,
      to: ExecutionStatus,
      fields: Record<string, unknown> = {}
    ): Promise<boolean> {
      const updated = await db
        .update(executions)
        .set({ status: to, ...fields })
        .where(and(eq(executions.id, id), eq(executions.status, from)))
        .returning();
      return updated.length > 0;
    }

    /** Terminal transition: stamps the finish time and duration. */
    function finishFields(fields: Record<string, unknown>) {
      const finishedAt = new Date();
      return {
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        ...fields,
      };
    }

    return {
      id,
      requestId,
      allowed: true,
      estimated: decision.estimated,
      // Read live: an extension the trial grant covers turns it on.
      get usingTrialCredits() {
        return usingTrialCredits;
      },

      async complete(result: CompleteExecutionInput = {}) {
        const inputTokens = result.usage?.inputTokens ?? 0;
        const outputTokens = result.usage?.outputTokens ?? 0;
        const totalTokens =
          result.usage?.totalTokens ?? inputTokens + outputTokens;
        // The model the run reports is the one it is charged for, when
        // it has a price. A runtime may report the provider's own id
        // (unprefixed, often dated), which the price registry does not
        // hold, and a run that cannot be priced cannot be settled: it
        // is then charged as the model admission priced, with the
        // reported id kept beside it.
        const model =
          result.model !== undefined &&
          (input.model === undefined || isModelRegistered(result.model))
            ? result.model
            : (input.model ?? result.model);
        const metadata = result.metadata ?? input.metadata;
        const settledMetadata =
          result.model !== undefined && result.model !== model
            ? { ...metadata, reportedModel: result.model }
            : metadata;
        // Before the claim: a measurement the hold does not cover
        // throws here and the run stays open.
        const settlesAt = measuredSettlement(input, result);

        // Claim the right to settle BEFORE spending money, so a second
        // complete() — or a complete() racing a fail() — cannot charge the
        // workspace again.
        // The usage is written with the claim, before any money moves,
        // so a crash after this point leaves enough on the row for
        // reconcile() to finish the job.
        if (
          !(await transition("running", "settling", {
            model: model ?? null,
            inputTokens,
            outputTokens,
            totalTokens,
            cacheReadTokens: result.usage?.cacheReadTokens ?? null,
            cacheWriteTokens: result.usage?.cacheWriteTokens ?? null,
            // What was measured replaces what was held as the row's
            // price and cost; `reservedMicros` keeps the hold.
            ...(result.charge ? { priceMicros: result.charge.amount } : {}),
            ...(result.providerCost
              ? { providerCostMicros: result.providerCost.amount }
              : {}),
          }))
        ) {
          // The run lost the right to settle: failed, or settled by
          // the stale sweep while it still ran. What it reports now is
          // not charged, and is recorded rather than dropped.
          await reportLateUsage({
            executionId: id,
            requestId,
            workspaceId: input.workspaceId,
            userId: input.userId,
            capability: input.capability,
            model: model ?? null,
            inputTokens,
            outputTokens,
            totalTokens,
          });
          return;
        }

        let charged: Money | undefined;
        if (ports.settleUsage) {
          try {
            const settled = await ports.settleUsage({
              workspaceId: input.workspaceId,
              userId: input.userId,
              requestId,
              capability: input.capability,
              billTo,
              model,
              inputTokens,
              outputTokens,
              totalTokens,
              cacheReadTokens: result.usage?.cacheReadTokens,
              cacheWriteTokens: result.usage?.cacheWriteTokens,
              usingTrialCredits,
              metadata: settledMetadata,
              price: settlesAt.price,
              providerCost: settlesAt.providerCost,
            });
            charged = settled?.charged;
          } catch (error) {
            // Usage is money: never silently drop it. The row stays
            // `settling` — a non-terminal state the stale sweep reports
            // — so the execution is visibly unsettled rather than
            // recorded as a successful free turn.
            log.error("Usage settlement failed", {
              executionId: id,
              requestId,
              workspaceId: input.workspaceId,
              error,
            });
            await recordAuditEvent({
              workspaceId: input.workspaceId,
              actorId: input.userId ?? null,
              action: "execution.settlement_failed",
              resourceKind: "execution",
              resourceId: id,
              outcome: "failed",
              metadata: {
                requestId,
                capability: input.capability,
                error: errorMessage(error),
              },
            });
            throw new SettlementPendingError(error);
          }
        }

        await transition(
          "settling",
          "succeeded",
          finishFields({
            model: model ?? null,
            inputTokens,
            outputTokens,
            totalTokens,
            chargedMicros: charged?.amount ?? null,
            // Only a real charge names the currency; a free capability
            // leaves whatever the hold wrote.
            ...(charged ? { currency: charged.currency } : {}),
          })
        );

        await recordAuditEvent({
          workspaceId: input.workspaceId,
          actorId: input.userId ?? null,
          action: "execution.completed",
          resourceKind: "execution",
          resourceId: id,
          metadata: {
            requestId,
            capability: input.capability,
            model,
            totalTokens,
            charged,
          },
        });
      },

      async progress({ usage }) {
        const inputTokens = usage?.inputTokens ?? 0;
        const outputTokens = usage?.outputTokens ?? 0;
        // Only while `running`: once settlement claimed the row, its
        // usage is the final one.
        await db
          .update(executions)
          .set({
            inputTokens,
            outputTokens,
            totalTokens: usage?.totalTokens ?? inputTokens + outputTokens,
            cacheReadTokens: usage?.cacheReadTokens ?? null,
            cacheWriteTokens: usage?.cacheWriteTokens ?? null,
            lastProgressAt: new Date(),
          })
          .where(and(eq(executions.id, id), eq(executions.status, "running")));
        // A hold lapses when nothing renews it, and a lapsed hold is
        // no longer counted against the balance. A run that is alive
        // keeps its own. A hold that cannot be kept is not a reason to
        // stop the run.
        if (ports.keepHold) {
          try {
            await ports.keepHold({
              workspaceId: input.workspaceId,
              requestId,
            });
          } catch (error) {
            log.warn("Hold not kept", {
              executionId: id,
              error: errorMessage(error),
            });
          }
        }
      },

      async extend({ workload } = {}) {
        if (!stepwise) return { allowed: true };
        const extension = await ports.extendHold!({
          workspaceId: input.workspaceId,
          userId: input.userId,
          capability: input.capability,
          requestId,
          billTo,
          model: input.model,
          workload,
        });
        if (!extension.allowed) {
          log.info("Hold extension refused", {
            executionId: id,
            requestId,
            code: extension.code,
          });
          return {
            allowed: false,
            code: extension.code,
            reason: extension.reason,
            estimated: extension.estimated,
            retryAt: extension.retryAt,
          };
        }
        if (extension.usingTrialCredits) usingTrialCredits = true;
        if (extension.estimated) {
          // Settlement and release act on the port's own record, so a
          // failed write here costs nothing.
          try {
            await recordExtendedHold(id, extension.estimated);
          } catch (error) {
            log.warn("Could not record the extended hold", {
              executionId: id,
              requestId,
              error: errorMessage(error),
            });
          }
        }
        return {
          allowed: true,
          estimated: extension.estimated,
          usingTrialCredits: extension.usingTrialCredits ?? false,
        };
      },

      async fail({ error }: { error: unknown }) {
        // Only from `running`. Once complete() has claimed the row for
        // settlement, a late abort must not release a hold that is
        // about to be charged.
        const transitioned = await transition(
          "running",
          "failed",
          finishFields({ errorMessage: errorMessage(error).slice(0, 1000) })
        );
        if (!transitioned) return;

        if (ports.releaseHold) {
          try {
            await ports.releaseHold({
              workspaceId: input.workspaceId,
              requestId,
            });
          } catch (releaseError) {
            // Non-fatal: an unreleased hold expires on its own.
            log.warn("Hold release failed", {
              executionId: id,
              requestId,
              error: errorMessage(releaseError),
            });
          }
        }

        await recordAuditEvent({
          workspaceId: input.workspaceId,
          actorId: input.userId ?? null,
          action: "execution.failed",
          resourceKind: "execution",
          resourceId: id,
          outcome: "failed",
          metadata: {
            requestId,
            capability: input.capability,
            error: errorMessage(error),
          },
        });
      },
    };
  }

  return { begin, reconcile: createReconcile(ports) };
}

export type Executions = ReturnType<typeof createExecutions>;
