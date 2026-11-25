"use client";

/**
 * Client-side settings tab bar, split out so `settings/layout.tsx` can
 * stay a server component.
 *
 * Tabs come from `@/lib/settings-nav` (consumer config, shipped by this
 * item). Each tab's `titleKey` is a fully-qualified message key
 * resolved through a namespace-less `useTranslations()` — the same
 * contract as `chatConfig.starters` — so a tab a consumer adds can
 * point into any namespace it owns, not just this item's.
 *
 * Each tab is rendered as the link itself (one focus stop, no control
 * nested in another). Navigation goes through `@/i18n/navigation`: `Link`
 * localizes the href, and `usePathname` returns the locale-stripped
 * path, so `endsWith` matching works identically in every locale.
 */

import { useTranslations } from "use-intl";

import { Link, usePathname } from "@showcase/i18n/navigation";
import { Tabs, TabsList, TabsTrigger } from "@showcase/components/ui/tabs";
import { settingsTabs } from "@showcase/lib/settings-nav";

function activeTabValue(pathname: string | null): string {
  const fallback = settingsTabs[0]?.value ?? "";
  if (!pathname) return fallback;
  for (const tab of settingsTabs) {
    if (pathname.endsWith(tab.href)) return tab.value;
  }
  // Bare `/settings` (the index redirect, or a consumer page mounted
  // there) highlights the first tab rather than nothing.
  return fallback;
}

export function SettingsTabs() {
  // Namespace-less: `titleKey` values are fully-qualified (see the
  // module doc comment).
  const t = useTranslations();
  const pathname = usePathname();
  const activeTab = activeTabValue(pathname);

  return (
    <Tabs value={activeTab}>
      {/* The list's horizontal height is set under this variant, which
          wins over a bare `h-auto`: tabs that wrap on a phone need the
          height released under the same variant. */}
      <TabsList className="w-full flex-wrap justify-start gap-1 bg-transparent p-0 group-data-horizontal/tabs:h-auto">
        {settingsTabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              render={<Link href={tab.href} />}
              nativeButton={false}
              className="flex-none gap-2 data-active:bg-card data-active:shadow-sm"
            >
              <Icon className="size-4" />
              {t(tab.titleKey)}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
