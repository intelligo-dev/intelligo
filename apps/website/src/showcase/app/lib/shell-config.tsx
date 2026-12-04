/**
 * What your product adds around the app shell, without editing
 * `layout.tsx` or `components/shell/*`. Every slot is optional and takes
 * a component with no props; one that needs data fetches it itself.
 *
 *  - `bannerTop`: above the page content on every authenticated page
 *    (a trial banner, an incident notice).
 *  - `headerRight`: the right end of the header (a notification bell,
 *    a language switcher).
 *  - `sidebarContent`: the sidebar under the navigation (conversation
 *    history). May be an async server component; it refreshes with the
 *    page. Hiding itself when the sidebar collapses is its own call.
 *  - `onboardingRedirect`: where a signed-in user who has not finished
 *    onboarding is sent (default `/onboarding`), or `false` for a
 *    product without an onboarding step. Point it at a route outside
 *    `(app)`: one this layout wraps would redirect to itself forever.
 *
 * For example:
 *
 *   import { TrialBanner } from "@showcase/components/trial/trial-banner";
 *
 *   export const shellConfig = defineShellConfig({
 *     bannerTop: TrialBanner,
 *   });
 *
 * With the chat item installed, its conversation history goes in the
 * sidebar — the chat page has no list of its own:
 *
 *   import { ChatHistory } from "@showcase/components/chat/chat-history";
 *
 *   export const shellConfig = defineShellConfig({
 *     sidebarContent: ChatHistory,
 *   });
 *
 * The contract, with every slot, is `lib/seams/shell.ts`.
 */

import { defineShellConfig } from "@showcase/lib/seams/shell";

export type { ShellConfig } from "@showcase/lib/seams/shell";

export const shellConfig = defineShellConfig({});
