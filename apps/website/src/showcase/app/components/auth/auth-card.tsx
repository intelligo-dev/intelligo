/**
 * Shared auth page shell.
 *
 * Ships with `auth-login`; `auth-signup`, `auth-password-reset`, and
 * `auth-email-verification` all import it from `@/components/auth/auth-card`
 * once installed (see those items' descriptions for the cross-item
 * dependency). The product's mark and the frame come from
 * `@/lib/auth-config`, so every auth page takes them from one place and
 * this file stays as shipped.
 */

import type { ReactNode } from "react";

import { Link } from "@showcase/i18n/navigation";
import { authConfig } from "@showcase/lib/auth-config";

interface AuthCardProps {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** The mark over the title, when the product has one. */
function TitleMark() {
  if (!authConfig.logo) return null;
  return (
    <span
      data-slot="auth-mark"
      role={authConfig.name ? "img" : undefined}
      aria-label={authConfig.name}
      aria-hidden={authConfig.name ? undefined : true}
      className="mb-5 size-9 text-foreground"
    >
      {authConfig.logo}
    </span>
  );
}

export function AuthCard({
  title,
  description,
  children,
  footer,
}: AuthCardProps) {
  if (authConfig.frame === "plain") {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="flex h-14 items-center px-4 sm:px-6">
          {authConfig.logo ? (
            <Link
              href={authConfig.homeHref ?? "/"}
              aria-label={authConfig.name}
              className="size-7 rounded-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {authConfig.logo}
            </Link>
          ) : null}
        </header>
        <div className="flex flex-1 justify-center px-4 pt-12 pb-12 sm:pt-24">
          <div className="w-full max-w-sm">
            <div className="mb-6 flex flex-col items-center text-center">
              <TitleMark />
              <h1 className="text-2xl font-medium tracking-tight text-foreground">
                {title}
              </h1>
              {description && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
            {/* The forms keep their own markup; their fields and buttons
                are made taller and rounder here, through their slots. */}
            <div className="[&_[data-slot=button]]:h-11 [&_[data-slot=button]]:rounded-xl [&_[data-slot=button]]:text-base [&_[data-slot=input]]:h-11 [&_[data-slot=input]]:rounded-xl [&_[data-slot=input]]:bg-background [&_[data-slot=input]]:px-3.5">
              {children}
            </div>
            {footer && <div className="mt-6">{footer}</div>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="rounded-xl border border-border bg-card p-8 shadow-sm">
          <div className="mb-6 flex flex-col items-center text-center">
            <TitleMark />
            <h1 className="text-2xl font-bold text-foreground">{title}</h1>
            {description && (
              <p className="mt-1 text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {children}
          {footer && <div className="mt-6">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
