"use client";

/**
 * The second step of sign-in, for an account with an authenticator set
 * up: the six-digit code from the app, or one of the backup codes saved
 * when it was set up. The password has already been accepted; nothing
 * is signed in until a code is.
 */

import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";

import { authClient } from "@showcase/shims/auth-client";

import { useRouter } from "@showcase/i18n/navigation";
import { Alert, AlertDescription } from "@showcase/components/ui/alert";
import { Button } from "@showcase/components/ui/button";
import { Input } from "@showcase/components/ui/input";
import { Field, FieldLabel } from "@showcase/components/ui/field";
import { Spinner } from "@showcase/components/ui/spinner";

export function TwoFactorStep({
  next,
  onBack,
}: {
  /** Where to go once signed in: a path on this site. */
  next: string;
  /** Back to the email and password. */
  onBack: () => void;
}) {
  const t = useTranslations("auth-login");
  const router = useRouter();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entered = code.trim();
    if (!entered) return;
    setError(null);
    setPending(true);
    try {
      const result = backup
        ? await authClient.twoFactor.verifyBackupCode({ code: entered })
        : await authClient.twoFactor.verifyTotp({ code: entered });
      if (result.error) {
        setError(
          result.error.status === 429
            ? t("twoFactor.errors.tooMany")
            : t("twoFactor.errors.wrongCode")
        );
        setPending(false);
        return;
      }
      router.push(next);
    } catch {
      setError(t("loginForm.errors.unexpected"));
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {backup ? t("twoFactor.backupPrompt") : t("twoFactor.prompt")}
      </p>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Field>
        <FieldLabel htmlFor="two-factor-code">
          {backup ? t("twoFactor.backupLabel") : t("twoFactor.codeLabel")}
        </FieldLabel>
        <Input
          id="two-factor-code"
          // One field for both kinds of code, so the keyboard and the
          // autofill hint follow which one is being asked for.
          key={backup ? "backup" : "totp"}
          inputMode={backup ? "text" : "numeric"}
          autoComplete="one-time-code"
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value)}
          disabled={pending}
        />
      </Field>

      <Button
        type="submit"
        className="w-full"
        disabled={pending || !code.trim()}
        aria-busy={pending || undefined}
      >
        {pending ? (
          <>
            <Spinner data-icon="inline-start" />
            {t("twoFactor.submitting")}
          </>
        ) : (
          t("twoFactor.submit")
        )}
      </Button>

      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          className="font-medium text-primary hover:text-primary/80"
          onClick={() => {
            setBackup((value) => !value);
            setCode("");
            setError(null);
          }}
        >
          {backup ? t("twoFactor.useApp") : t("twoFactor.useBackup")}
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground"
          onClick={onBack}
        >
          {t("twoFactor.back")}
        </button>
      </div>
    </form>
  );
}
