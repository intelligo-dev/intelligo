import { CheckCircle2 } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { requireWorkspace } from "@intelligo-dev/auth";
import { getCheckoutSession } from "@intelligo-dev/billing";
import { createLogger } from "@intelligo-dev/core/logger";

import { Link, redirect } from "@/i18n/navigation";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckoutPending } from "@/components/billing/checkout-pending";

/**
 * Centred, at a reading width, with a gutter on a phone. Spelt out:
 * `container` in Tailwind 4 sets a width and no margin or padding, so
 * the card sat against the left edge and touched a phone's sides.
 */
const FRAME = "mx-auto w-full max-w-2xl px-4 py-16";

const log = createLogger("Checkout");

interface CheckoutSuccessPageProps {
  searchParams: Promise<{ session_id?: string }>;
}

/**
 * Verifies the checkout through `getCheckoutSession`
 * (`@intelligo-dev/billing`) rather than the workspace's local
 * subscription row: Stripe's webhook can land after the browser's
 * redirect here, and reading the checkout session shows the right plan
 * regardless of webhook timing.
 */
export default async function CheckoutSuccessPage({
  searchParams,
}: CheckoutSuccessPageProps) {
  const t = await getTranslations("checkout");
  const { session_id: sessionId } = await searchParams;

  if (!sessionId) {
    redirect({ href: "/pricing", locale: await getLocale() });
    return null; // redirect throws; this narrows sessionId for TS
  }

  const { workspace } = await requireWorkspace();

  try {
    const session = await getCheckoutSession({
      sessionId,
      workspaceId: workspace.id,
    });

    if (session.status === "complete" && session.isSubscriptionActive) {
      return (
        <div className={FRAME}>
          <Card className="border-success/30">
            <CardHeader className="text-center">
              <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-success/10">
                <CheckCircle2 className="size-10 text-success" />
              </div>
              <CardTitle className="text-3xl">{t("success.title")}</CardTitle>
              <CardDescription className="text-base">
                {session.planName
                  ? t("success.planActive", { planName: session.planName })
                  : t("success.subscriptionActive")}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6">
              <div className="rounded-lg border bg-background p-4">
                <div className="flex items-center justify-between">
                  <div>
                    {session.planName && (
                      <p className="font-medium">
                        {t("success.planLabel", { planName: session.planName })}
                      </p>
                    )}
                    {session.billingInterval && (
                      <p className="text-sm text-muted-foreground">
                        {session.billingInterval === "month"
                          ? t("success.billedMonthly")
                          : t("success.billedYearly")}
                      </p>
                    )}
                  </div>
                  <StatusBadge status="success" dot>
                    {t("success.status")}
                  </StatusBadge>
                </div>
              </div>

              {session.customerEmail && (
                <p className="text-center text-sm text-muted-foreground">
                  {t("success.receiptSent", { email: session.customerEmail })}
                </p>
              )}
            </CardContent>

            <CardFooter className="flex flex-col gap-3 sm:flex-row">
              <Button
                className="w-full sm:flex-1"
                render={<Link href="/dashboard" />}
                nativeButton={false}
              >
                {t("actions.goToDashboard")}
              </Button>
              <Button
                variant="outline"
                className="w-full sm:flex-1"
                render={<Link href="/settings/billing" />}
                nativeButton={false}
              >
                {t("actions.viewBillingSettings")}
              </Button>
            </CardFooter>
          </Card>
        </div>
      );
    }

    if (session.status !== "complete") {
      // Asks again by itself; a completed session renders the card above.
      return (
        <div className={FRAME}>
          <CheckoutPending />
        </div>
      );
    }

    return (
      <div className={FRAME}>
        <Card>
          <CardHeader className="text-center">
            <CardTitle>{t("received.title")}</CardTitle>
            <CardDescription>{t("received.description")}</CardDescription>
          </CardHeader>
          <CardFooter className="justify-center gap-3">
            <Button render={<Link href="/dashboard" />} nativeButton={false}>
              {t("actions.goToDashboard")}
            </Button>
            <Button
              variant="outline"
              render={<Link href="/settings/billing" />}
              nativeButton={false}
            >
              {t("actions.viewBillingSettings")}
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  } catch (error) {
    // The session could not be read: a stale or mistyped id, another
    // workspace's session, or the payment provider not answering. The
    // billing service reports all of these the same way, so the page
    // cannot tell a customer who paid from a link that never was a
    // payment. It says neither, points at billing settings, where a
    // payment that was made shows, and leaves the operator a line.
    log.error("Checkout session could not be read", {
      sessionId,
      workspaceId: workspace.id,
      error,
    });
    return (
      <div className={FRAME}>
        <Card>
          <CardHeader className="text-center">
            <CardTitle>{t("fallback.title")}</CardTitle>
            <CardDescription>{t("fallback.description")}</CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground">
              {t("fallback.note")}
            </p>
          </CardContent>
          <CardFooter className="justify-center gap-3">
            <Button render={<Link href="/dashboard" />} nativeButton={false}>
              {t("actions.goToDashboard")}
            </Button>
            <Button
              variant="outline"
              render={<Link href="/settings/billing" />}
              nativeButton={false}
            >
              {t("actions.viewBillingSettings")}
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }
}
