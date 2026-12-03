"use server";

/**
 * Privacy settings server actions — thin transport over the
 * framework's identity service (`@intelligo-dev/core/identity`):
 * authenticate the caller, call the service, map any
 * `IdentityServiceError` to a friendly message, and revalidate. No
 * business rules here — fact ownership checks, the memory-audit write,
 * and data-export aggregation all live in the service.
 */

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { createLogger } from "@intelligo-dev/core/logger";

const log = createLogger("privacy-settings");

import { isAuthGuardError, requireWorkspace } from "@intelligo-dev/auth";
import {
  deleteFact as deleteFactService,
  deleteMemory as deleteMemoryService,
  exportIdentity as exportIdentityService,
  getAuditTrail as getAuditTrailService,
  isIdentityServiceError,
  listFacts as listFactsService,
  listMemories as listMemoriesService,
  type IdentityExport,
  type UserFact,
  type UserMemoryAuditRow,
} from "@intelligo-dev/core/identity";
import type { ActionResult } from "@intelligo-dev/next";

import { exportProductData } from "@/lib/privacy-export";

export type PrivacyActionResult<T = undefined> = ActionResult<T>;

type Translator = Awaited<
  ReturnType<typeof getTranslations<"privacy-settings">>
>;

function friendlyMessage(t: Translator): Partial<Record<string, string>> {
  return {
    not_found: t("errors.notFound"),
    invalid_input: t("errors.invalidInput"),
    database_error: t("errors.databaseError"),
  };
}

function friendlyError(error: unknown, t: Translator): string {
  if (isIdentityServiceError(error)) {
    return friendlyMessage(t)[error.code] ?? error.message;
  }
  // `Error#message` can carry internals (SQL, hostnames) to the UI.
  // A caller the guard refused is not a fault.
  if (!isAuthGuardError(error)) {
    log.error("A privacy action failed", { error });
  }
  return t("errors.somethingWentWrong");
}

const PRIVACY_SETTINGS_PATH = "/settings/privacy";
const AUDIT_TRAIL_PAGE_SIZE = 50;

/** The caller's own facts, most important and most confident first. */
export async function listFacts(): Promise<UserFact[]> {
  const { user, workspace } = await requireWorkspace();
  return listFactsService({ userId: user.id, workspaceId: workspace.id });
}

/** Delete one of the caller's own facts. Records the deletion in the audit trail. */
export async function deleteFact(factId: string): Promise<PrivacyActionResult> {
  const t = await getTranslations("privacy-settings");
  try {
    const { user, workspace } = await requireWorkspace();
    await deleteFactService(
      { userId: user.id, workspaceId: workspace.id },
      factId
    );
    revalidatePath(PRIVACY_SETTINGS_PATH);
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/** A memory as the page shows it: no embedding, no source ids. */
export type MemoryRow = {
  id: string;
  kind: string;
  content: string;
  importance: number;
  createdAt: Date;
};

/** The caller's own memories, the most important first. */
export async function listMemories(): Promise<MemoryRow[]> {
  const { user, workspace } = await requireWorkspace();
  const memories = await listMemoriesService({
    userId: user.id,
    workspaceId: workspace.id,
  });
  return memories.map(({ id, kind, content, importance, createdAt }) => ({
    id,
    kind,
    content,
    importance,
    createdAt,
  }));
}

/** Delete one of the caller's own memories. Records the deletion in the audit trail. */
export async function deleteMemory(
  memoryId: string
): Promise<PrivacyActionResult> {
  const t = await getTranslations("privacy-settings");
  try {
    const { user, workspace } = await requireWorkspace();
    await deleteMemoryService(
      { userId: user.id, workspaceId: workspace.id },
      memoryId
    );
    revalidatePath(PRIVACY_SETTINGS_PATH);
    return { success: true, data: undefined };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/**
 * A GDPR-style export of everything stored about the caller: facts,
 * memories, their latest profile snapshot and the full audit trail,
 * with what the product keeps about them (`@/lib/privacy-export`) under
 * `product`. Client-triggered, in-browser download — not a streamed
 * endpoint.
 */
export async function exportIdentity(): Promise<
  PrivacyActionResult<IdentityExport & { product?: Record<string, unknown> }>
> {
  const t = await getTranslations("privacy-settings");
  try {
    const { user, workspace } = await requireWorkspace();
    const actor = { userId: user.id, workspaceId: workspace.id };
    const [identity, product] = await Promise.all([
      exportIdentityService(actor),
      exportProductData(actor),
    ]);
    return {
      success: true,
      data: product ? { ...identity, product } : identity,
    };
  } catch (error) {
    return { success: false, error: friendlyError(error, t) };
  }
}

/** The caller's most recent memory-audit rows, most recent first. */
export async function getAuditTrail(): Promise<UserMemoryAuditRow[]> {
  const { user, workspace } = await requireWorkspace();
  return getAuditTrailService(
    { userId: user.id, workspaceId: workspace.id },
    { limit: AUDIT_TRAIL_PAGE_SIZE }
  );
}
