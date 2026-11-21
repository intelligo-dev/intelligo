/**
 * The most workspaces one person may own in this deployment, whatever
 * their plan: the ceiling Better-Auth enforces on every creation. A
 * plan's own limit is the workspace service's `checkWorkspaceLimit`
 * port and sits under it; raise the ceiling when a plan allows more.
 */

import { createRegistryRef } from "@intelligo-dev/core/registry";

export const DEFAULT_WORKSPACE_CEILING = 5;

const ceiling = createRegistryRef<number>(
  "auth/workspace-ceiling",
  DEFAULT_WORKSPACE_CEILING
);

/** Set from the composition root; the last call wins. */
export function setWorkspaceCeiling(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("The workspace ceiling is a whole number, 1 or more.");
  }
  ceiling.set(limit);
}

export function getWorkspaceCeiling(): number {
  return ceiling.get();
}

/** For tests composing a fresh root. */
export function clearWorkspaceCeiling(): void {
  ceiling.set(DEFAULT_WORKSPACE_CEILING);
}

/** True when owning `ownedCount` workspaces leaves no room for another. */
export function workspaceCeilingReached(ownedCount: number): boolean {
  return ownedCount >= ceiling.get();
}
