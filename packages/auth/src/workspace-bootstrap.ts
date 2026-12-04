/**
 * What runs once a user's personal workspace exists: trial credits, a
 * welcome note, a referral bonus. The product decides, so auth takes it
 * as a handler set from the composition root and never imports billing.
 *
 * The workspace is created by the `user.create` hook at signup, or by
 * `ensureUserWorkspace` when that hook did not get to it; both call the
 * handler, for the one workspace each of them created.
 */

import { createLogger } from "@intelligo-dev/core/logger";
import { createRegistryRef } from "@intelligo-dev/core/registry";
import { runInBackground } from "@intelligo-dev/core/request-context";

const log = createLogger("WorkspaceBootstrap");

export type WorkspaceCreated = {
  workspaceId: string;
  userId: string;
  email: string;
};

export type WorkspaceCreatedHandler = (
  created: WorkspaceCreated
) => Promise<void>;

const handler = createRegistryRef<WorkspaceCreatedHandler | null>(
  "auth/workspace-created",
  null
);

/** Set from the composition root; the last call wins. */
export function setWorkspaceCreatedHandler(
  next: WorkspaceCreatedHandler
): void {
  handler.set(next);
}

export function clearWorkspaceCreatedHandler(): void {
  handler.set(null);
}

/** What names a new user's personal workspace. */
export type PersonalWorkspaceNamer = (user: {
  name?: string | null;
  email: string;
}) => string;

const namer = createRegistryRef<PersonalWorkspaceNamer | null>(
  "auth/personal-workspace-name",
  null
);

/**
 * Set from the composition root to name personal workspaces in the
 * product's own words and language; the last call wins. It runs at
 * signup, outside any request, so it cannot read the user's locale.
 */
export function setPersonalWorkspaceName(next: PersonalWorkspaceNamer): void {
  namer.set(next);
}

export function clearPersonalWorkspaceName(): void {
  namer.set(null);
}

/**
 * The name a user's personal workspace is created with: the product's,
 * or "<name>'s Workspace" when it sets none or returns nothing.
 */
export function personalWorkspaceName(user: {
  name?: string | null;
  email: string;
}): string {
  const custom = namer.get()?.(user)?.trim();
  return custom || `${user.name || "User"}'s Workspace`;
}

/**
 * How a created workspace reaches the handler when the product wants
 * the bootstrap retried: it puts the workspace on a queue of its own,
 * whose worker calls `runWorkspaceCreated`.
 */
export type WorkspaceCreatedDelivery = (
  created: WorkspaceCreated
) => Promise<void>;

const delivery = createRegistryRef<WorkspaceCreatedDelivery | null>(
  "auth/workspace-created-delivery",
  null
);

/**
 * Set from the composition root to make the bootstrap durable. Without
 * it the handler runs once, in the background, and a failure is only
 * logged: trial credits that could not be granted at signup are never
 * granted. With it the workspace is handed to the product's queue, and
 * a handler that fails is run again by that queue. `null` unbinds it.
 */
export function setWorkspaceCreatedDelivery(
  next: WorkspaceCreatedDelivery | null
): void {
  delivery.set(next);
}

/**
 * Runs the bound handler for a workspace taken off a queue, and throws
 * when it fails, so the queue runs it again. The handler must be safe
 * to run twice for one workspace. `payload` is what the delivery was
 * given, as the queue stored it.
 */
export async function runWorkspaceCreated(payload: unknown): Promise<void> {
  const created = payload as Partial<WorkspaceCreated> | null;
  if (
    typeof created?.workspaceId !== "string" ||
    typeof created.userId !== "string" ||
    typeof created.email !== "string"
  ) {
    throw new Error(
      "runWorkspaceCreated takes the created workspace: workspaceId, userId and email."
    );
  }
  await handler.get()?.({
    workspaceId: created.workspaceId,
    userId: created.userId,
    email: created.email,
  });
}

/**
 * Starts the bootstrap without waiting for it: it never fails the
 * signup that created the workspace, and the bound background runner
 * keeps it going after the response.
 *
 * With a delivery bound the workspace goes to the product's queue; if
 * the queue cannot take it, the handler runs here once, as it would
 * without one. A handler that fails here is logged.
 */
export function workspaceCreated(
  created: WorkspaceCreated,
  run: WorkspaceCreatedHandler | null = handler.get()
): void {
  if (!run) return;
  const failed = (error: unknown) =>
    log.error("Workspace bootstrap failed", {
      workspaceId: created.workspaceId,
      error,
    });
  const deliver = delivery.get();
  if (!deliver) {
    runInBackground(run(created).catch(failed));
    return;
  }
  runInBackground(
    deliver(created).catch((error) => {
      log.error("Workspace bootstrap could not be queued; running it once", {
        workspaceId: created.workspaceId,
        error,
      });
      return run(created).catch(failed);
    })
  );
}
