"use client";

/**
 * Two-step sign-in: set an authenticator app up, or turn it off. Both
 * ask for the password, and both go to Better-Auth's own endpoints.
 *
 * Setting up shows the key for the app and the backup codes once, and
 * is not on until a code from the app has been entered: a key that
 * never reached an app must not lock its owner out.
 */

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { authClient } from "@intelligo-dev/auth/client";

import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Setup {
  /** The `otpauth://` address an authenticator app opens. */
  uri: string;
  /** The same secret, for typing into an app by hand. */
  key: string;
  backupCodes: string[];
}

/** Message keys for what Better-Auth refuses these for. */
function refusal(error: { code?: string; status?: number }) {
  if (error.code === "INVALID_PASSWORD") return "wrongPassword" as const;
  if (error.status === 429) return "tooMany" as const;
  if (error.status === 403) return "forbidden" as const;
  return "somethingWentWrong" as const;
}

export function TwoFactorSettings({ enabled }: { enabled: boolean }) {
  const t = useTranslations("security-settings");
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const fail = (found: { code?: string; status?: number }) =>
    setError(t(`twoFactor.errors.${refusal(found)}`));

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch {
      setError(t("twoFactor.errors.somethingWentWrong"));
    } finally {
      setPending(false);
    }
  }

  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const result = await authClient.twoFactor.enable({ password });
      if (result.error) return fail(result.error);
      // An authenticator app is the method the framework sets up.
      if (!("totpURI" in result.data)) return fail({});
      const uri = result.data.totpURI;
      setSetup({
        uri,
        key: new URL(uri).searchParams.get("secret") ?? "",
        backupCodes: result.data.backupCodes,
      });
      setPassword("");
    });
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const result = await authClient.twoFactor.verifyTotp({
        code: code.trim(),
      });
      if (result.error) {
        return setError(
          t(
            result.error.status === 429
              ? "twoFactor.errors.tooMany"
              : "twoFactor.errors.wrongCode"
          )
        );
      }
      setSetup(null);
      setCode("");
      toast.success(t("twoFactor.turnedOn"));
      router.refresh();
    });
  }

  function turnOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const result = await authClient.twoFactor.disable({ password });
      if (result.error) return fail(result.error);
      setPassword("");
      toast.success(t("twoFactor.turnedOff"));
      router.refresh();
    });
  }

  const alert = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );

  if (setup) {
    return (
      <form onSubmit={confirm} noValidate className="max-w-md space-y-4">
        <ol className="list-decimal space-y-4 ps-5 text-sm">
          <li className="space-y-2">
            <p>{t("twoFactor.setup.addKey")}</p>
            <code
              data-testid="two-factor-key"
              className="block break-all rounded-md bg-muted px-3 py-2 font-mono text-sm"
            >
              {setup.key}
            </code>
            <a
              href={setup.uri}
              className="inline-block font-medium text-primary hover:text-primary/80"
            >
              {t("twoFactor.setup.openApp")}
            </a>
          </li>
          <li className="space-y-2">
            <p>{t("twoFactor.setup.saveCodes")}</p>
            <ul
              data-testid="two-factor-backup-codes"
              className="grid grid-cols-2 gap-1 rounded-md bg-muted px-3 py-2 font-mono text-sm"
            >
              {setup.backupCodes.map((backupCode) => (
                <li key={backupCode}>{backupCode}</li>
              ))}
            </ul>
          </li>
          <li className="space-y-2">
            <Label htmlFor="two-factor-confirm">
              {t("twoFactor.setup.enterCode")}
            </Label>
            <Input
              id="two-factor-confirm"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={pending}
            />
          </li>
        </ol>
        {alert}
        <div className="flex gap-2">
          <Button type="submit" disabled={pending || !code.trim()}>
            {t("twoFactor.setup.confirm")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setSetup(null);
              setCode("");
              setError(null);
            }}
          >
            {t("twoFactor.setup.cancel")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={enabled ? turnOff : begin}
      noValidate
      className="max-w-md space-y-4"
    >
      <p className="text-sm font-medium">
        {enabled ? t("twoFactor.on") : t("twoFactor.off")}
      </p>
      {alert}
      <div className="space-y-2">
        <Label htmlFor="two-factor-password">
          {t("twoFactor.passwordLabel")}
        </Label>
        <Input
          id="two-factor-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={pending}
        />
      </div>
      <Button
        type="submit"
        variant={enabled ? "outline" : "default"}
        disabled={pending || !password}
      >
        {enabled ? t("twoFactor.turnOff") : t("twoFactor.setUp")}
      </Button>
    </form>
  );
}
