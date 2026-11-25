/**
 * Sign-in pages configuration — consumer-owned, imported by server and
 * client components alike (so it holds values, never server-only code).
 *
 * Every auth page (`auth-login`, `auth-signup`, `auth-password-reset`,
 * `auth-email-verification`) renders inside `AuthCard` and reads this
 * file, so the product's mark and the pages' look are set once here
 * rather than in a component:
 *
 *  - `logo`: the product's mark. It fills the box it is given, so pass
 *    an element sized `size-full`. Shown over the title, and in the
 *    page's corner in the `plain` frame.
 *  - `name`: the product's name, the mark's accessible label.
 *  - `homeHref`: where the mark in the corner leads. Defaults to `/`.
 *  - `frame`: `card` draws the form inside a bordered card, centred on
 *    the page. `plain` drops the card: one narrow column under the
 *    title, with taller, rounder fields and buttons.
 *  - `labels`: `above` puts each field's label over it. `inside` shows
 *    it as the field's placeholder; the label stays in the markup for
 *    screen readers.
 *
 *   import { Mark } from "@showcase/components/product/mark";
 *
 *   export const authConfig: AuthConfig = {
 *     logo: <Mark className="size-full" />,
 *     name: "Acme",
 *     frame: "plain",
 *     labels: "inside",
 *   };
 */

import type { ReactNode } from "react";

export interface AuthConfig {
  logo?: ReactNode;
  name?: string;
  homeHref?: string;
  frame?: "card" | "plain";
  labels?: "above" | "inside";
}

export const authConfig: AuthConfig = {};
