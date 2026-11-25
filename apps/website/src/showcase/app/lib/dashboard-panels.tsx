/**
 * Dashboard panels — consumer-owned, server-side.
 *
 * What the product shows on the home page under the composer: the
 * workspace's own figures, the next step, recent work. Each panel is a
 * server component (it may be async and read the database), rendered in
 * the order listed, each inside its own Suspense boundary so a slow one
 * does not hold the page.
 *
 * Kept apart from `dashboard-config.tsx`, which client components
 * import: a server component must not reach the browser bundle.
 *
 *   import { UsagePanel } from "@showcase/components/product/usage-panel";
 *
 *   export const dashboardPanels: DashboardPanel[] = [
 *     { id: "usage", Panel: UsagePanel },
 *   ];
 *
 * Every query a panel makes filters by the `workspaceId` it is given,
 * and by `userId` where the data is private to the user.
 */

import type { ReactNode } from "react";

export interface DashboardPanelProps {
  workspaceId: string;
  userId: string;
}

export interface DashboardPanel {
  /** Stable key for the panel. */
  id: string;
  Panel: (props: DashboardPanelProps) => ReactNode | Promise<ReactNode>;
}

export const dashboardPanels: DashboardPanel[] = [];
