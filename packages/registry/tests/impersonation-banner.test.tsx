/**
 * A platform admin acting as a user is told so on every page of the
 * app, by name, with the one control that ends it.
 */

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import en from "../base/app-shell/messages/en.json";

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: { name?: string }) => {
    const text = key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          node && typeof node === "object"
            ? (node as Record<string, unknown>)[part]
            : undefined,
        en
      );
    return typeof text === "string"
      ? text.replace("{name}", values?.name ?? "")
      : key;
  },
}));
vi.mock("@/actions/impersonation", () => ({
  stopImpersonationAction: async () => undefined,
}));
vi.mock("@/components/ui/button", () => ({
  Button: (props: { children: unknown; type?: string }) => (
    <button type={props.type as "submit"}>{props.children as string}</button>
  ),
}));

const { ImpersonationBanner } =
  await import("../base/app-shell/components/impersonation-banner");

describe("ImpersonationBanner", () => {
  it("names who is being acted as and offers to stop", async () => {
    const html = renderToStaticMarkup(
      await ImpersonationBanner({ name: "Sarnai Bold" })
    );

    expect(html).toContain("Sarnai Bold");
    expect(html).toContain('data-slot="impersonation-banner"');
    expect(html).toContain('role="status"');
    expect(html).toMatch(/<form[^>]*>.*<button type="submit">/s);
    expect(html).toContain(en.impersonation.stop);
  });

  it("escapes a name, which is the user's own text", async () => {
    const html = renderToStaticMarkup(
      await ImpersonationBanner({ name: "<img src=x onerror=alert(1)>" })
    );
    expect(html).not.toContain("<img");
  });
});
