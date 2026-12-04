"use client";

/**
 * Change the password while signed in. The form calls Better-Auth's
 * endpoint, not a server action: the endpoint limits attempts, checks
 * the current password, and gives this browser a new session while it
 * ends every other one. The server holds the password rule; the checks
 * here only spare a round trip.
 */

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { authClient } from "@intelligo-dev/auth/client";

import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The framework's rule: both cases and a number, 8 to 128 characters. */
function meetsRule(password: string): boolean {
  return (
    password.length >= 8 &&
    password.length <= 128 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password)
  );
}

/** Message keys for what Better-Auth refuses a change for. */
const REFUSALS: Record<string, "wrongCurrent" | "noPassword"> = {
  INVALID_PASSWORD: "wrongCurrent",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "noPassword",
};

export function ChangePasswordForm() {
  const t = useTranslations("security-settings");
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function problem(): string | null {
    if (!meetsRule(next)) return t("password.errors.weak");
    if (next !== confirm) return t("password.errors.mismatch");
    if (next === current) return t("password.errors.same");
    return null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = problem();
    setError(found);
    if (found) return;

    setPending(true);
    try {
      const result = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (result.error) {
        const refusal = REFUSALS[result.error.code ?? ""];
        if (refusal) setError(t(`password.errors.${refusal}`));
        else if (result.error.status === 429) {
          setError(t("password.errors.tooMany"));
        } else if (result.error.status === 403) {
          setError(t("errors.forbidden"));
        } else setError(t("errors.somethingWentWrong"));
        return;
      }
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.success(t("password.changed"));
      router.refresh();
    } catch {
      setError(t("errors.somethingWentWrong"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-md space-y-4">
      {error && (
        <p
          id="change-password-error"
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="current-password">{t("password.currentLabel")}</Label>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          disabled={pending}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="new-password">{t("password.newLabel")}</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(event) => setNext(event.target.value)}
          disabled={pending}
          aria-describedby="new-password-hint"
          required
        />
        <p id="new-password-hint" className="text-sm text-muted-foreground">
          {t("password.hint")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirm-password">{t("password.confirmLabel")}</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          disabled={pending}
          required
        />
      </div>

      <Button type="submit" disabled={pending || !current || !next}>
        {pending ? t("password.submitting") : t("password.submit")}
      </Button>
    </form>
  );
}
