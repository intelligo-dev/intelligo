/**
 * The auth pages' frame, as `lib/auth-config.tsx` sets it: the card by
 * default, the plain column with taller fields when asked, and the
 * product's mark in both.
 */

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({
  authConfig: {} as Record<string, unknown>,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/auth-config", () => ({
  get authConfig() {
    return state.authConfig;
  },
}));

const { AuthCard } = await import("../base/auth-login/components/auth-card");

const render = () =>
  renderToStaticMarkup(
    <AuthCard title="Welcome back" description="Log in">
      <form data-testid="form" />
    </AuthCard>
  );

/** Every class token on the element that wraps the form. */
function formWrapperClasses(html: string): string[] {
  const match = /<div class="([^"]*)"><form data-testid="form">/.exec(html);
  return match ? match[1]!.replace(/&amp;/g, "&").split(/\s+/) : [];
}

beforeEach(() => {
  state.authConfig = {};
});

describe("AuthCard", () => {
  it("draws the bordered card and no mark as shipped", () => {
    const html = render();
    expect(html).toContain("rounded-xl border border-border bg-card");
    expect(html).not.toContain('data-slot="auth-mark"');
    expect(html).not.toContain("<header");
    expect(html).toContain("Welcome back");
  });

  it("puts the product's mark over the title, named for a screen reader", () => {
    state.authConfig = { logo: <svg data-mark="" />, name: "Acme" };
    const html = render();
    expect(html).toContain('data-slot="auth-mark"');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Acme"');
  });

  it("hides a mark that has no name from a screen reader", () => {
    state.authConfig = { logo: <svg data-mark="" /> };
    const html = render();
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="img"');
  });

  describe("the plain frame", () => {
    beforeEach(() => {
      state.authConfig = {
        frame: "plain",
        logo: <svg data-mark="" />,
        name: "Acme",
        homeHref: "/start",
      };
    });

    it("drops the card and links the mark home from the corner", () => {
      const html = render();
      expect(html).not.toContain("border border-border bg-card");
      expect(html).toMatch(
        /<header[^>]*><a href="\/start"[^>]*aria-label="Acme"/
      );
    });

    it("links the mark to the root when no home is set", () => {
      state.authConfig = { frame: "plain", logo: <svg data-mark="" /> };
      expect(render()).toMatch(/<header[^>]*><a href="\/"/);
    });

    it("makes both the buttons and the fields taller and rounder, one rule per class", () => {
      const classes = formWrapperClasses(render());
      // Each class is one slot selector and one utility: two rules run
      // together would be a class Tailwind never generates.
      for (const token of classes) {
        expect(token).toMatch(/^\[&_\[data-slot=(button|input)\]\]:[\w.-]+$/);
      }
      expect(classes).toEqual(
        expect.arrayContaining([
          "[&_[data-slot=button]]:h-11",
          "[&_[data-slot=button]]:rounded-xl",
          "[&_[data-slot=button]]:text-base",
          "[&_[data-slot=input]]:h-11",
          "[&_[data-slot=input]]:rounded-xl",
        ])
      );
    });
  });
});
