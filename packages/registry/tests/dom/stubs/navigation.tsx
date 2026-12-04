/**
 * `@/i18n/navigation` for the DOM tests. The scaffold's file wraps
 * next-intl's navigation, which needs the Next.js router; a component
 * under test needs only links that render and a router that records.
 */

import type { AnchorHTMLAttributes, ReactNode } from "react";
import { vi } from "vitest";

export const router = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  prefetch: vi.fn(),
};

export const useRouter = () => router;
export const usePathname = () => "/";
export const redirect = vi.fn();
export const getPathname = ({ href }: { href: string }) => href;

export function Link({
  href,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  children?: ReactNode;
}) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}
