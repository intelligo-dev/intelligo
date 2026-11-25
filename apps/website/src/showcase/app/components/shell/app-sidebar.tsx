"use client";

/**
 * The shell's sidebar. `items` replaces the nav from `@/lib/nav-config`
 * entirely. It collapses to an icon rail on desktop (⌘/Ctrl-B, or the
 * header's trigger) and slides in as a sheet on mobile.
 */

import * as React from "react";
import { useTranslations } from "use-intl";
import type { LucideIcon } from "lucide-react";

import { Link, usePathname } from "@showcase/i18n/navigation";
import {
  AISidebar,
  AISidebarContent,
  AISidebarFooter,
  AISidebarHeader,
  AISidebarItem,
  AISidebarMenu,
  AISidebarMenuItem,
  AISidebarRail,
  AISidebarSection,
  useAISidebarPanel,
} from "@showcase/components/ui/ai-sidebar";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher, type Workspace } from "./workspace-switcher";
import { brandConfig } from "@showcase/lib/brand-config";
import { navItems as configuredNavItems } from "@showcase/lib/nav-config";

export interface NavItem {
  /**
   * A message key in the `app-shell` namespace (e.g.
   * `"sidebar.nav.dashboard"`), not a literal title.
   */
  titleKey: string;
  href: string;
  icon?: LucideIcon;
}

interface AppSidebarProps {
  workspace: Workspace | null;
  workspaces: Workspace[];
  user: {
    name: string | null;
    email: string;
    image?: string | null;
  };
  items?: NavItem[];
  /** Rendered under the navigation — `shellConfig.sidebarContent`. */
  children?: React.ReactNode;
}

/** The mark and the name; the mark alone on the collapsed rail. */
function SidebarBrand() {
  const { collapsed } = useAISidebarPanel();
  return (
    <Link
      href={brandConfig.homeHref ?? "/dashboard"}
      aria-label={brandConfig.name}
      className="flex h-9 items-center gap-2 rounded-lg px-2 text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    >
      {brandConfig.logo ? (
        <span className="size-6 shrink-0">{brandConfig.logo}</span>
      ) : null}
      {collapsed || !brandConfig.name ? null : (
        <span className="truncate text-[17px] font-semibold tracking-tight">
          {brandConfig.name}
        </span>
      )}
    </Link>
  );
}

export function AppSidebar({
  workspace,
  workspaces,
  user,
  items = configuredNavItems,
  children,
}: AppSidebarProps) {
  const pathname = usePathname();
  const t = useTranslations("app-shell");

  // With a brand the product leads and the switcher moves to the footer.
  const branded = Boolean(brandConfig.logo || brandConfig.name);
  const switcher = (
    <WorkspaceSwitcher currentWorkspace={workspace} workspaces={workspaces} />
  );
  const switcherInFooter =
    branded &&
    (brandConfig.workspaceSwitcher !== "multiple" || workspaces.length > 1);

  return (
    <AISidebar
      collapsible="icon"
      label={t("sidebar.label")}
      closeLabel={t("sidebar.close")}
    >
      <AISidebarHeader>{branded ? <SidebarBrand /> : switcher}</AISidebarHeader>

      <AISidebarContent>
        <AISidebarSection>
          <AISidebarMenu>
            {items.map((item) => {
              const isActive =
                pathname === item.href || pathname?.startsWith(`${item.href}/`);
              return (
                <AISidebarMenuItem key={item.href}>
                  <AISidebarItem
                    isActive={isActive}
                    icon={item.icon ? <item.icon /> : undefined}
                    tooltip={t(item.titleKey)}
                    render={<Link href={item.href} />}
                  >
                    {t(item.titleKey)}
                  </AISidebarItem>
                </AISidebarMenuItem>
              );
            })}
          </AISidebarMenu>
        </AISidebarSection>
        {children}
      </AISidebarContent>

      <AISidebarFooter>
        {switcherInFooter ? switcher : null}
        <UserMenu user={user} />
      </AISidebarFooter>
      <AISidebarRail label={t("sidebar.toggle")} />
    </AISidebar>
  );
}
