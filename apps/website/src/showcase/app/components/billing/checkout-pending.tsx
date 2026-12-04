"use client";

/**
 * The checkout page while the payment provider has not finished the
 * session. The page is rendered on the server from the session's state,
 * so asking again is a refresh: it is asked for at two, four, eight and
 * sixteen seconds, and when the session completes the server renders
 * the success card in this one's place. After thirty seconds it stops
 * and points at billing settings, which the webhook keeps current.
 */

import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { Button } from "@showcase/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@showcase/components/ui/card";
import { Spinner } from "@showcase/components/ui/spinner";
import { Link, useRouter } from "@showcase/i18n/navigation";

/** When the page is asked for again, in ms after it was shown. */
const ASK_AGAIN_AT = [2_000, 6_000, 14_000, 30_000] as const;

export function CheckoutPending() {
  const t = useTranslations("checkout");
  const router = useRouter();
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    const last = ASK_AGAIN_AT[ASK_AGAIN_AT.length - 1];
    const timers = ASK_AGAIN_AT.map((at) =>
      setTimeout(() => {
        router.refresh();
        if (at === last) setWaiting(false);
      }, at)
    );
    return () => timers.forEach(clearTimeout);
  }, [router]);

  return (
    <Card>
      <CardHeader className="text-center" role="status">
        <CardTitle>
          {waiting ? t("pending.title") : t("received.title")}
        </CardTitle>
        <CardDescription>
          {waiting ? t("pending.description") : t("received.description")}
        </CardDescription>
      </CardHeader>
      {waiting ? (
        <CardContent className="flex justify-center">
          <Spinner className="size-8 text-muted-foreground" />
        </CardContent>
      ) : null}
      <CardFooter className="justify-center">
        <Button
          variant="outline"
          render={<Link href="/settings/billing" />}
          nativeButton={false}
        >
          {t("actions.checkBillingSettings")}
        </Button>
      </CardFooter>
    </Card>
  );
}
