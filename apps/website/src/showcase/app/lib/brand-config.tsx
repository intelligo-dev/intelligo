/**
 * Brand configuration — consumer-owned, imported by client components
 * (so it holds values, never server-only code).
 *
 * As shipped it is empty and the sidebar leads with the workspace
 * switcher. Give it a `name` or a `logo` and the product leads instead:
 * the mark and the name sit at the top of the sidebar, linking to
 * `homeHref`, and the workspace switcher moves to the footer.
 *
 *  - `logo`: the product's mark. It fills the box it is given, so pass
 *    an element sized `size-full`. On the collapsed rail it shows alone.
 *  - `name`: the product's name, beside the mark.
 *  - `homeHref`: where the mark leads a signed-in user. Defaults to
 *    `/dashboard`.
 *  - `workspaceSwitcher`: `always` keeps the switcher in the footer for
 *    everyone, which is also how a person creates a second workspace.
 *    `multiple` shows it only to someone who belongs to more than one,
 *    for a product where a workspace is not something people manage.
 *
 *   import { Mark } from "@showcase/components/product/mark";
 *
 *   export const brandConfig: BrandConfig = {
 *     logo: <Mark className="size-full" />,
 *     name: "Acme",
 *     homeHref: "/dashboard",
 *   };
 */

import type { ReactNode } from "react";

export interface BrandConfig {
  logo?: ReactNode;
  name?: string;
  homeHref?: string;
  workspaceSwitcher?: "always" | "multiple";
}

export const brandConfig: BrandConfig = {};
