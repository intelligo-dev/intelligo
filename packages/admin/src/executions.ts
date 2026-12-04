import "server-only";

/**
 * A workspace's runs for the console, paged, and one run in full: the
 * execution row and the ledger row its settlement wrote. What a support
 * ticket needs when it quotes an id.
 */

import { db } from "@intelligo-dev/core/db";
import { organization, usageRecords } from "@intelligo-dev/core/db/schema";
import { currency, money, type Money } from "@intelligo-dev/core/money";
import { executions, type Execution } from "@intelligo-dev/executions";
import { PROVIDER_CURRENCY } from "@intelligo-dev/executions/pricing";
import { and, count, desc, eq, ne, or } from "drizzle-orm";

import { assertPlatformAdmin } from "./gate";

/**
 * Recent executions for one workspace — the support-ticket view;
 * `offset` skips that many of the newest, for the next page.
 */
export async function listWorkspaceExecutions(
  workspaceId: string,
  limit = 50,
  offset = 0
): Promise<Execution[]> {
  await assertPlatformAdmin();
  return db
    .select()
    .from(executions)
    .where(eq(executions.workspaceId, workspaceId))
    .orderBy(desc(executions.startedAt), desc(executions.id))
    .limit(Math.min(Math.max(1, limit), 200))
    .offset(Math.max(0, Math.floor(offset)));
}

/** How many executions a workspace has, for paging `listWorkspaceExecutions`. */
export async function countWorkspaceExecutions(
  workspaceId: string
): Promise<number> {
  await assertPlatformAdmin();
  const [row] = await db
    .select({ n: count() })
    .from(executions)
    .where(eq(executions.workspaceId, workspaceId));
  return Number(row?.n ?? 0);
}

export type ExecutionDetail = {
  execution: Execution;
  /** Null when the workspace is gone. */
  workspaceName: string | null;
  /**
   * The ledger row settlement wrote for the run: what the provider was
   * paid and what was charged. Null for a run that has not settled, was
   * refused or failed, or ran with no billing bound.
   */
  usage: {
    id: string;
    recordedAt: Date;
    /** `ai_tokens` or `fixed_charge`. */
    type: string;
    providerCost: Money;
    charged: Money;
    /** `platform` when the deployment paid; null when the workspace did. */
    billTo: "platform" | null;
    conversationId: string | null;
  } | null;
};

/**
 * The run `ref` names, by its execution id or its request id — a chat
 * refusal and a trace carry either. With `workspaceId`, only a run of
 * that workspace. Null when there is none.
 */
export async function getExecutionDetail(
  ref: string,
  options: { workspaceId?: string } = {}
): Promise<ExecutionDetail | null> {
  await assertPlatformAdmin();
  const id = ref.trim();
  if (!id) return null;

  const [row] = await db
    .select({ execution: executions, workspaceName: organization.name })
    .from(executions)
    .leftJoin(organization, eq(organization.id, executions.workspaceId))
    .where(
      and(
        or(eq(executions.id, id), eq(executions.requestId, id)),
        options.workspaceId
          ? eq(executions.workspaceId, options.workspaceId)
          : undefined
      )
    )
    .limit(1);
  if (!row) return null;

  const [record] = await db
    .select({
      id: usageRecords.id,
      recordedAt: usageRecords.recordedAt,
      type: usageRecords.type,
      providerCostMicros: usageRecords.providerCostMicros,
      chargedMicros: usageRecords.chargedMicros,
      currency: usageRecords.currency,
      billTo: usageRecords.billTo,
      conversationId: usageRecords.conversationId,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.workspaceId, row.execution.workspaceId),
        eq(usageRecords.requestId, row.execution.requestId),
        // A credit is not a settlement, whatever key it was given.
        ne(usageRecords.type, "credit")
      )
    )
    .limit(1);

  return {
    execution: row.execution,
    workspaceName: row.workspaceName ?? null,
    usage: record
      ? {
          id: record.id,
          recordedAt: record.recordedAt,
          type: record.type,
          providerCost: money(
            Number(record.providerCostMicros ?? 0),
            PROVIDER_CURRENCY
          ),
          charged: money(
            Number(record.chargedMicros ?? 0),
            currency(record.currency)
          ),
          billTo: record.billTo === "platform" ? "platform" : null,
          conversationId: record.conversationId ?? null,
        }
      : null,
  };
}
