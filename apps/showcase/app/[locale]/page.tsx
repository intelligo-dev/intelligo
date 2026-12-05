import type { Metadata } from "next";
import {
  BlocksIcon,
  CalculatorIcon,
  MessageSquareTextIcon,
  ReceiptIcon,
  SearchCheckIcon,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { getAuthSession } from "@intelligo-dev/auth";

import { Gallery } from "@/components/public/gallery";
import {
  SiteFooter,
  SiteHeader,
  SOURCE_URL,
} from "@/components/public/site-chrome";
import { SpendMeter } from "@/components/public/spend-meter";
import { Button } from "@/components/ui/button";
import { ScrollReveal } from "@/components/ui/animated-list";
import { Link } from "@/i18n/navigation";
import { spendSummary } from "@/lib/budget";
import catalog from "@/lib/ideas/intelligo-catalog.json";
import { toPublicCard, type PublicCard } from "@/lib/ideas/public";
import { listGallery } from "@/lib/ideas/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  return {
    title: { absolute: t("meta.title") },
    description: t("meta.description"),
    openGraph: { title: t("meta.title"), description: t("meta.description") },
  };
}

const STEPS = [
  { key: "talk", icon: MessageSquareTextIcon },
  { key: "evidence", icon: SearchCheckIcon },
  { key: "economics", icon: CalculatorIcon },
  { key: "build", icon: BlocksIcon },
] as const;

export default async function Landing() {
  const [t, session, gallery, summary] = await Promise.all([
    getTranslations("site"),
    getAuthSession().catch(() => null),
    listGallery(24).catch(() => []),
    spendSummary().catch(() => null),
  ]);
  const cards = gallery
    .map(toPublicCard)
    .filter((card): card is PublicCard => card !== null);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader signedIn={Boolean(session)} />
      <main className="flex-1">
        <section className="container mx-auto grid gap-10 px-4 py-16 lg:grid-cols-[1.3fr_1fr] lg:py-24">
          <div className="space-y-6">
            <p className="text-sm font-medium text-muted-foreground">
              {t("hero.eyebrow")}
            </p>
            <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              {t("hero.title")}
            </h1>
            <p className="max-w-xl text-lg text-muted-foreground text-pretty">
              {t("hero.body")}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                size="lg"
                render={<Link href={session ? "/chat" : "/signup"} />}
              >
                {t("cta.validateYours")}
              </Button>
              <Button
                size="lg"
                variant="outline"
                render={<a href={SOURCE_URL} rel="noreferrer" />}
              >
                {t("cta.source")}
              </Button>
            </div>
          </div>
          <div className="space-y-4 self-end">
            {summary && <SpendMeter summary={summary} />}
            <div className="rounded-xl border bg-card p-4 text-sm">
              <p className="font-medium">{t("built.title")}</p>
              <p className="mt-1 text-muted-foreground">
                {t("built.body", {
                  items: catalog.items.length,
                  version: catalog.frameworkVersion,
                })}
              </p>
            </div>
          </div>
        </section>

        <section className="border-y bg-muted/30">
          <div className="container mx-auto grid gap-6 px-4 py-12 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(({ key, icon: Icon }, index) => (
              <ScrollReveal key={key} delay={index * 0.05}>
                <Icon className="size-5 text-muted-foreground" aria-hidden />
                <h2 className="mt-3 font-medium">{t(`steps.${key}.title`)}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(`steps.${key}.body`)}
                </p>
              </ScrollReveal>
            ))}
          </div>
        </section>

        <section
          id="gallery"
          className="container mx-auto space-y-6 px-4 py-16"
        >
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              {t("gallery.title")}
            </h2>
            <p className="text-muted-foreground">{t("gallery.body")}</p>
          </div>
          <Gallery cards={cards} />
        </section>

        <section className="container mx-auto px-4 pb-20">
          <div className="flex flex-col items-start gap-4 rounded-2xl border bg-card p-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-xl font-semibold">
                <ReceiptIcon className="size-5" aria-hidden />
                {t("bill.title")}
              </h2>
              <p className="max-w-2xl text-sm text-muted-foreground">
                {t("bill.body")}
              </p>
            </div>
            <Button variant="outline" render={<Link href="/spend" />}>
              {t("bill.cta")}
            </Button>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
