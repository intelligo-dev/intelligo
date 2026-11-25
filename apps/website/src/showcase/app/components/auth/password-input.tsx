"use client";

/**
 * A password field with a button that shows what was typed. Ships with
 * `auth-login`; the other auth items' forms import it from
 * `@/components/auth/password-input`.
 */

import { useState } from "react";
import { useTranslations } from "use-intl";
import { Eye, EyeOff } from "lucide-react";

import { Input } from "@showcase/components/ui/input";

export function PasswordInput(
  props: Omit<React.ComponentProps<typeof Input>, "type">
) {
  const t = useTranslations("auth-login");
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      {/* Inline, so padding a frame sets on the field through its slot
          does not put the text under the button. */}
      <Input
        {...props}
        type={shown ? "text" : "password"}
        style={{ ...props.style, paddingRight: "2.75rem" }}
      />
      <button
        type="button"
        onClick={() => setShown((current) => !current)}
        aria-label={shown ? t("password.hide") : t("password.show")}
        aria-pressed={shown}
        disabled={props.disabled}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
