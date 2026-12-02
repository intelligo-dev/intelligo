import { getLocale, getTranslations } from "next-intl/server";
/**
 * The layout for every route under `(app)`. Checks, in order:
 *
 * 1. A session, checked here because middleware only reads the cookie.
 *    None → `/login`, with the page asked for as `?next=` when
 *    `proxy.ts` records it; one for an account scheduled for deletion →
 *    `/restore-account` (the auth-login item).
 * 2. Completed onboarding. Incomplete → `shellConfig.onboardingRedirect`
 *    (`/onboarding` unless the seam says otherwise; `false` skips the
 *    check). The onboarding route is a sibling of `(app)`, so this
 *    cannot redirect into itself; if you nest onboarding under `(app)`,
 *    skip this check on that route.
 * 3. An active workspace. `ensureUserWorkspace` creates one if none
 *    exists; what a new workspace starts with is the handler
 *    `lib/intelligo.ts` sets with `setWorkspaceCreatedHandler`.
 */

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import type { ReactNode } from "react";

import {
  auth,
  ensureUserWorkspace,
  getAuthSession,
  getPendingDeletion,
  getWorkspaceContextById,
  isImpersonating,
} from "@intelligo-dev/auth";
import { requestedPath, withNext } from "@intelligo-dev/auth/edge";
import { db } from "@intelligo-dev/core/db";
import { users } from "@intelligo-dev/core/db/schema";

import { AppSidebar } from "@/components/shell/app-sidebar";
import { ImpersonationBanner } from "@/components/shell/impersonation-banner";
import { PageTransition } from "@/components/shell/page-transition";
import { ShellHeader } from "@/components/shell/shell-header";
import { TimeZoneCookie } from "@/components/shell/time-zone-cookie";
import { AISidebarInset, AISidebarProvider } from "@/components/ui/ai-sidebar";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { shellConfig } from "@/lib/shell-config";

const SKIP_LINK_CLASS =
  "sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:border focus:border-ring focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:outline-none focus:ring-3 focus:ring-ring/40";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const hdrs = await headers();
  // The page asked for, when `proxy.ts` records it: a reader sent to
  // sign in or to onboarding comes back to it.
  const next = requestedPath(hdrs, routing.locales);

  const session = await getAuthSession();
  if (!session) {
    // A signed-in account scheduled for deletion goes to the restore
    // screen; everyone else signs in.
    const pending = await getPendingDeletion();
    redirect({
      href: pending ? "/restore-account" : withNext("/login", next),
      locale: await getLocale(),
    });
    return null;
  }

  // Read with `in`: a seam written before the field existed declares a
  // ShellConfig without it, and still compiles.
  const onboarding =
    "onboardingRedirect" in shellConfig
      ? shellConfig.onboardingRedirect
      : undefined;
  if (onboarding !== false) {
    const [userRecord] = await db
      .select({ onboardingCompleted: users.onboardingCompleted })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);

    if (userRecord && !userRecord.onboardingCompleted) {
      redirect({
        href: withNext(
          typeof onboarding === "string" ? onboarding : "/onboarding",
          next
        ),
        locale: await getLocale(),
      });
      return null;
    }
  }

  // The workspaces are listed once, for the check and for the switcher,
  // and the check is handed the session this layout already read.
  const listWorkspaces = () =>
    auth.api.listOrganizations({ headers: hdrs }).then((orgs) => orgs ?? []);
  const listed = await listWorkspaces();
  const activeWorkspaceId = await ensureUserWorkspace(session.user, hdrs, {
    organizations: listed,
    activeOrganizationId:
      (session.session as { activeOrganizationId?: string | null })
        .activeOrganizationId ?? null,
  });

  const [workspaces, workspaceContext] = await Promise.all([
    // An empty list means the check has just created the first one.
    listed.length > 0 ? listed : listWorkspaces(),
    getWorkspaceContextById(activeWorkspaceId),
  ]);

  if (!workspaceContext) {
    redirect({ href: "/login", locale: await getLocale() });
    return null;
  }

  const workspaceList = workspaces.map((org) => ({
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo: org.logo ?? null,
  }));

  // The shell is exactly one screen tall and the page region scrolls
  // inside it. A shell that grows with its page scrolls the window
  // instead, and a page that pins something to the bottom — the chat
  // composer — or scrolls its own region — the transcript — has no
  // height to work in.
  const SidebarContent = shellConfig.sidebarContent;
  const t = await getTranslations("app-shell");
  return (
    <AISidebarProvider className="h-svh min-h-0 overflow-hidden">
      {/* The first focusable element: keyboard users jump past the sidebar. */}
      <a href="#main-content" className={SKIP_LINK_CLASS}>
        {t("skipToContent")}
      </a>
      {/* Renders nothing; tells the server which day it is here. */}
      <TimeZoneCookie />
      <AppSidebar
        workspace={workspaceContext.workspace}
        workspaces={workspaceList}
        user={{
          name: session.user.name,
          email: session.user.email,
          image: session.user.image,
        }}
      >
        {SidebarContent ? <SidebarContent /> : null}
      </AppSidebar>
      <AISidebarInset
        id="main-content"
        tabIndex={-1}
        className="min-h-0 overflow-hidden outline-none"
      >
        <ShellHeader>
          {shellConfig.headerRight && (
            <div className="ml-auto flex items-center gap-2">
              <shellConfig.headerRight />
            </div>
          )}
        </ShellHeader>
        {/* A platform admin acting as this user: said on every page. */}
        {isImpersonating(session.session) ? (
          <ImpersonationBanner name={session.user.name || session.user.email} />
        ) : null}
        {shellConfig.bannerTop && <shellConfig.bannerTop />}
        <PageTransition className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </PageTransition>
      </AISidebarInset>
    </AISidebarProvider>
  );
}
