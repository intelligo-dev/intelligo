/**
 * The shell's onboarding gate, as the `lib/shell-config.tsx` seam sets
 * it: the default sends an unfinished user to /onboarding, a path sends
 * them there, and `false` skips the check without reading the user row.
 * And the way back: a redirect to sign-in or onboarding carries the page
 * `proxy.ts` recorded as `?next=`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  shellConfig: {} as Record<string, unknown>,
  onboardingCompleted: false,
  userQueries: 0,
  redirects: [] as string[],
  signedIn: true,
  /** What `proxy.ts` recorded for the request, when it records one. */
  requestedPath: null as string | null,
}));

class Redirected extends Error {}

vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers(
      state.requestedPath ? { "x-intelligo-path": state.requestedPath } : {}
    ),
}));
vi.mock("@intelligo-dev/auth", () => ({
  auth: { api: { listOrganizations: async () => [] } },
  ensureUserWorkspace: async () => "ws-1",
  getAuthSession: async () =>
    state.signedIn
      ? {
          session: { activeOrganizationId: "ws-1" },
          user: { id: "user-1", name: "U", email: "u@x" },
        }
      : null,
  getPendingDeletion: async () => null,
  getWorkspaceContextById: async () => ({ workspace: { id: "ws-1" } }),
  isImpersonating: () => false,
}));
vi.mock("@/i18n/routing", () => ({
  routing: { locales: ["en", "mn"], defaultLocale: "en" },
}));
vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            state.userQueries++;
            return [{ onboardingCompleted: state.onboardingCompleted }];
          },
        }),
      }),
    }),
  },
}));
vi.mock("@intelligo-dev/core/db/schema", () => ({ users: {} }));
vi.mock("drizzle-orm", () => ({ eq: () => undefined }));
vi.mock("@/i18n/navigation", () => ({
  redirect: ({ href }: { href: string }) => {
    state.redirects.push(href);
    throw new Redirected(href);
  },
}));
vi.mock("@/lib/shell-config", () => ({
  get shellConfig() {
    return state.shellConfig;
  },
}));
vi.mock("@/components/shell/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/shell/impersonation-banner", () => ({
  ImpersonationBanner: () => null,
}));
vi.mock("@/components/shell/page-transition", () => ({
  PageTransition: () => null,
}));
vi.mock("@/components/shell/shell-header", () => ({ ShellHeader: () => null }));
vi.mock("@/components/shell/time-zone-cookie", () => ({
  TimeZoneCookie: () => null,
}));
vi.mock("@/components/ui/ai-sidebar", () => ({
  AISidebarInset: () => null,
  AISidebarProvider: () => null,
}));

const { default: AppLayout } = await import("../base/app-shell/layout");

async function render(): Promise<string | null> {
  try {
    await AppLayout({ children: null });
    return null;
  } catch (error) {
    if (error instanceof Redirected) return error.message;
    throw error;
  }
}

beforeEach(() => {
  state.shellConfig = {};
  state.onboardingCompleted = false;
  state.userQueries = 0;
  state.redirects = [];
  state.signedIn = true;
  state.requestedPath = null;
});

describe("the onboarding gate", () => {
  it("sends an unfinished user to /onboarding by default", async () => {
    expect(await render()).toBe("/onboarding");
  });

  it("sends them where the seam says", async () => {
    state.shellConfig = { onboardingRedirect: "/welcome" };
    expect(await render()).toBe("/welcome");
  });

  it("skips the check, and the query, when the seam says false", async () => {
    state.shellConfig = { onboardingRedirect: false };
    expect(await render()).toBeNull();
    expect(state.userQueries).toBe(0);
  });

  it("lets a user who finished onboarding through", async () => {
    state.onboardingCompleted = true;
    expect(await render()).toBeNull();
  });
});

describe("the way back", () => {
  it("sends a signed-out reader to sign in with the page they asked for", async () => {
    state.signedIn = false;
    state.requestedPath = "/en/match?program=12";
    expect(await render()).toBe("/login?next=%2Fmatch%3Fprogram%3D12");
  });

  it("sends them to plain /login when no proxy recorded a path", async () => {
    state.signedIn = false;
    expect(await render()).toBe("/login");
  });

  it("carries the page through onboarding, to the seam's path too", async () => {
    state.requestedPath = "/chat/abc";
    expect(await render()).toBe("/onboarding?next=%2Fchat%2Fabc");

    state.shellConfig = { onboardingRedirect: "/welcome" };
    expect(await render()).toBe("/welcome?next=%2Fchat%2Fabc");
  });

  it("never carries a path that is not on this site", async () => {
    state.signedIn = false;
    state.requestedPath = "//evil.example/x";
    expect(await render()).toBe("/login");
  });
});
