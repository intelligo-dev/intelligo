import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";
import { PathnameContext } from "@ui/i18n/navigation";
import type { Workspace } from "@ui/components/shell/workspace-switcher";
import appShellMessages from "@ui/messages/en/app-shell.json";
import dashboardMessages from "@ui/messages/en/dashboard.json";
import chatMessages from "@ui/messages/en/chat.json";
import usageMessages from "@ui/messages/en/usage.json";
import appShellMn from "@ui/messages/mn/app-shell.json";
import dashboardMn from "@ui/messages/mn/dashboard.json";
import chatMn from "@ui/messages/mn/chat.json";

/**
 * Everything the real app-shell/dashboard/chat surface (src/ui — see
 * scripts/sync-ui.mjs) needs mounted above it: their namespaces'
 * translations and a pathname for the sidebar's active-item state. The
 * workspace and user are the trial's own account. `film` is the
 * product's namespace: the labels its renderer seam gives each tool.
 */
export const WORKSPACE: Workspace = {
  id: "ws_film",
  name: "Ada Founder's Workspace",
  slug: "ada",
};
export const WORKSPACES: Workspace[] = [WORKSPACE];
export const USER = {
  name: "Ada Founder",
  email: "ada@example.com",
  image: null,
};

const FILM_MESSAGES = {
  tools: {
    makePlan: "Planned the work",
    markStep: "Updated the plan",
    searchMarket: "Searched the market",
    writeIdeaCard: "Idea card",
    buildLandingPage: "Landing page",
    unitEconomics: "Unit economics",
  },
};

export function FilmProviders({
  children,
  locale = "en",
}: {
  children: ReactNode;
  locale?: "en" | "mn";
}) {
  const messages =
    locale === "mn"
      ? {
          "app-shell": appShellMn,
          dashboard: dashboardMn,
          chat: chatMn,
          film: FILM_MESSAGES,
        }
      : {
          "app-shell": appShellMessages,
          dashboard: dashboardMessages,
          chat: chatMessages,
          usage: usageMessages,
          film: FILM_MESSAGES,
        };
  return (
    <IntlProvider
      locale={locale}
      timeZone="UTC"
      now={new Date("2026-11-09T12:00:00Z")}
      messages={messages}
      onError={() => {}}
      getMessageFallback={({ key }) => key.split(".").pop() ?? key}
    >
      <PathnameContext.Provider value="/chat">
        {children}
      </PathnameContext.Provider>
    </IntlProvider>
  );
}
