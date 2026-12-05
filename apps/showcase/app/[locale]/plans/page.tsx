import type { Metadata } from "next";
import { CheckIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { getAuthSession } from "@intelligo-dev/auth";

import { SiteFooter, SiteHeader } from "@/components/public/site-chrome";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { PLANS } from "@/lib/plans";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  return { title: t("plans.title"), description: t("plans.description") };
}

export const dynamic = "force-dynamic";

/**
 * The plans for a reader who has not signed up. The signed-in pricing page
 * (the `pricing` item) is where a workspace buys; this one only explains.
 */
export default async function PlansPage() {
  const [t, session] = await Promise.all([
    getTranslations("site"),
    getAuthSession().catch(() => null),
  ]);
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader signedIn={Boolean(session)} />
      <main className="container mx-auto max-w-4xl flex-1 space-y-8 px-4 py-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            {t("plans.title")}
          </h1>
          <p className="text-muted-foreground">{t("plans.description")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {Object.values(PLANS).map((plan) => (
            <Card key={plan.slug}>
              <CardHeader>
                <CardTitle>{plan.name}</CardTitle>
                <CardDescription>{plan.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-3xl font-semibold tabular-nums">
                  {"priceMonthly" in plan
                    ? t("plans.perMonth", { price: plan.priceMonthly })
                    : t("plans.free")}
                </p>
                <ul className="space-y-2 text-sm">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <CheckIcon
                        className="mt-0.5 size-4 shrink-0 text-success"
                        aria-hidden
                      />
                      {feature}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter>
                <Button
                  className="w-full"
                  variant={plan.slug === "pro" ? "default" : "outline"}
                  render={<Link href={session ? "/pricing" : "/signup"} />}
                >
                  {session ? t("plans.manage") : t("cta.validateYours")}
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{t("plans.testMode")}</p>
      </main>
      <SiteFooter />
    </div>
  );
}
