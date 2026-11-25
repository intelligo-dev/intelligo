"use client";

/**
 * Registration form over `@intelligo-dev/auth/client`.
 *
 * Where it goes next depends on the server's
 * `emailAndPassword.requireEmailVerification`. When it is on,
 * `signUp.email()` creates the user but returns `token: null` (no
 * session), so the form sends the visitor to `/verify-email` with their
 * address. When it is off, or the address is exempt, a session comes
 * back and the form goes straight to the dashboard.
 */

import { useState } from "react";
import { useTranslations } from "use-intl";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { authClient } from "@showcase/shims/auth-client";

import { Link, useRouter } from "@showcase/i18n/navigation";
import { Alert, AlertDescription } from "@showcase/components/ui/alert";
import { Button } from "@showcase/components/ui/button";
import { Input } from "@showcase/components/ui/input";
import { Field, FieldError, FieldLabel } from "@showcase/components/ui/field";
import { Spinner } from "@showcase/components/ui/spinner";
import { PasswordInput } from "@showcase/components/auth/password-input";
import { authConfig } from "@showcase/lib/auth-config";
import { signupSchema, type SignupInput } from "@showcase/lib/auth-validation";

/** `next`: where to go once signed up — a path on this site. */
export function SignupForm({ next = "/dashboard" }: { next?: string }) {
  const t = useTranslations("auth-signup");
  const inside = authConfig.labels === "inside";
  const labelClass = inside ? "sr-only" : undefined;
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
  });

  async function onSubmit(data: SignupInput) {
    try {
      setFormError(null);
      setIsLoading(true);

      const result = await authClient.signUp.email({
        name: data.name,
        email: data.email,
        password: data.password,
        // The emailed link lands on /verify-email, which shows an expired
        // or invalid token and offers a resend, then forwards to `next`.
        callbackURL: `/verify-email?next=${encodeURIComponent(next)}`,
      });

      if (result.error) {
        setFormError(
          result.error.message?.includes("already")
            ? t("signupForm.errors.accountExists")
            : (result.error.message ?? t("signupForm.errors.unexpected"))
        );
        setIsLoading(false);
        return;
      }

      if (!result.data?.token) {
        router.push(
          `/verify-email?email=${encodeURIComponent(data.email)}&next=${encodeURIComponent(next)}`
        );
        return;
      }

      router.push(next);
    } catch (error) {
      console.error("Signup error:", error);
      setFormError(t("signupForm.errors.unexpected"));
      setIsLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <Field data-invalid={errors.name ? true : undefined}>
        <FieldLabel htmlFor="name" className={labelClass}>
          {t("signupForm.nameLabel")}
        </FieldLabel>
        <Input
          id="name"
          type="text"
          autoComplete="name"
          placeholder={inside ? t("signupForm.nameLabel") : undefined}
          disabled={isLoading}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "name-error" : undefined}
          {...register("name")}
        />
        {errors.name && (
          <FieldError id="name-error">
            {t(`validation.${errors.name.message}`)}
          </FieldError>
        )}
      </Field>

      <Field data-invalid={errors.email ? true : undefined}>
        <FieldLabel htmlFor="email" className={labelClass}>
          {t("signupForm.emailLabel")}
        </FieldLabel>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          placeholder={inside ? t("signupForm.emailLabel") : undefined}
          disabled={isLoading}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
          {...register("email")}
        />
        {errors.email && (
          <FieldError id="email-error">
            {t(`validation.${errors.email.message}`)}
          </FieldError>
        )}
      </Field>

      <Field data-invalid={errors.password ? true : undefined}>
        <FieldLabel htmlFor="password" className={labelClass}>
          {t("signupForm.passwordLabel")}
        </FieldLabel>
        <PasswordInput
          id="password"
          autoComplete="new-password"
          placeholder={inside ? t("signupForm.passwordLabel") : undefined}
          disabled={isLoading}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={errors.password ? "password-error" : undefined}
          {...register("password")}
        />
        {errors.password && (
          <FieldError id="password-error">
            {t(`validation.${errors.password.message}`)}
          </FieldError>
        )}
      </Field>

      <Field data-invalid={errors.confirmPassword ? true : undefined}>
        <FieldLabel htmlFor="confirmPassword" className={labelClass}>
          {t("signupForm.confirmPasswordLabel")}
        </FieldLabel>
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          placeholder={
            inside ? t("signupForm.confirmPasswordLabel") : undefined
          }
          disabled={isLoading}
          aria-invalid={errors.confirmPassword ? true : undefined}
          aria-describedby={
            errors.confirmPassword ? "confirm-password-error" : undefined
          }
          {...register("confirmPassword")}
        />
        {errors.confirmPassword && (
          <FieldError id="confirm-password-error">
            {t(`validation.${errors.confirmPassword.message}`)}
          </FieldError>
        )}
      </Field>

      <Button
        type="submit"
        className="w-full"
        disabled={isLoading}
        aria-busy={isLoading || undefined}
      >
        {isLoading ? (
          <>
            <Spinner data-icon="inline-start" />
            {t("signupForm.submitting")}
          </>
        ) : (
          t("signupForm.submit")
        )}
      </Button>

      <p className="text-center text-sm text-muted-foreground">
        {t("signupForm.alreadyHaveAccount")}{" "}
        <Link
          href={
            next === "/dashboard"
              ? "/login"
              : `/login?next=${encodeURIComponent(next)}`
          }
          className="font-medium text-primary hover:text-primary/80"
        >
          {t("signupForm.logInLink")}
        </Link>
      </p>
    </form>
  );
}
