/**
 * The contract of the shell seam: what `lib/shell-config.tsx` may set.
 *
 * It arrives with the app-shell item and a sync keeps it current, so
 * the seam can gain a slot without an app's own `shell-config.tsx`
 * being touched. The seam file holds one thing, the product's values.
 */

import type { ComponentType } from "react";

export interface ShellConfig {
  /** Rendered inside `SidebarInset`, above `main`. Takes no props. */
  bannerTop?: ComponentType;
  /**
   * Rendered at the right end of the shell header — e.g. a
   * notification bell, a language switcher, or both. Takes no props.
   */
  headerRight?: ComponentType;
  /**
   * Rendered in the sidebar under the navigation — e.g. conversation
   * history. Takes no props; may be an async server component.
   */
  sidebarContent?: ComponentType;
  /**
   * Where a user who has not completed onboarding is sent before any
   * page under `(app)` renders. `false` sends nobody: the product has
   * no onboarding, or completes it elsewhere. Default `/onboarding`.
   */
  onboardingRedirect?: string | false;
}

/** Where onboarding sends someone when the seam does not say. */
export const DEFAULT_ONBOARDING_REDIRECT = "/onboarding";

/**
 * Checks a shell config against the contract and returns it as written.
 * The seam calls it so that its values are held to the contract this
 * file carries, whichever release wrote the seam.
 */
export function defineShellConfig(config: ShellConfig): ShellConfig {
  return config;
}

/**
 * Where a user who has not finished onboarding is sent, or `false` for
 * nobody. A seam written before the field existed sends to the default.
 */
export function onboardingRedirectOf(config: ShellConfig): string | false {
  return config.onboardingRedirect ?? DEFAULT_ONBOARDING_REDIRECT;
}
