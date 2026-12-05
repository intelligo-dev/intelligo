import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { getAuthSession } from "@intelligo-dev/auth";

import { SiteFooter, SiteHeader } from "@/components/public/site-chrome";
import { Progress } from "@/components/ui/progress";
import {
  StatCard,
  StatCardFooter,
  StatCardHeader,
  StatCardLabel,
  StatCardValue,
} from "@/components/ui/stat-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { spendSummary } from "@/lib/budget";
import { formatUsd } from "@/lib/ideas/format";
import { searchDailyLimit } from "@/lib/ideas/search-quota";
import { MODELS, PARTNER_MODEL_ID, SEARCH_FEE_MICROS } from "@/lib/models";
import { PLANS } from "@/lib/plans";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  return { title: t("spend.title"), description: t("spend.description") };
}

/** The demo's model bill in public: what it cost, what it may cost, and why. */
export default async function SpendPage() {
  const [t, session, summary] = await Promise.all([
    getTranslations("site"),
    getAuthSession().catch(() => null),
    spendSummary(),
  ]);
  const model = MODELS.find((m) => m.id === PARTNER_MODEL_ID)!;
  const remaining = Math.max(0, summary.caps.totalMicros - summary.totalMicros);
  const share = summary.caps.totalMicros
    ? (summary.totalMicros / summary.caps.totalMicros) * 100
    : 0;

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader signedIn={Boolean(session)} />
      <main className="container mx-auto max-w-4xl flex-1 space-y-8 px-4 py-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            {t("spend.title")}
          </h1>
          <p className="text-muted-foreground">{t("spend.description")}</p>
        </div>

        <div className="grid gap-3 @container sm:grid-cols-3">
          <StatCard>
            <StatCardHeader>
              <StatCardLabel>{t("spend.total")}</StatCardLabel>
              <StatCardValue>{formatUsd(summary.totalMicros)}</StatCardValue>
            </StatCardHeader>
            <StatCardFooter>
              <Progress
                value={share}
                className="h-1.5"
                aria-label={t("spend.total")}
              />
            </StatCardFooter>
          </StatCard>
          <StatCard>
            <StatCardHeader>
              <StatCardLabel>{t("spend.todayLabel")}</StatCardLabel>
              <StatCardValue>{formatUsd(summary.todayMicros)}</StatCardValue>
            </StatCardHeader>
            <StatCardFooter className="text-xs text-muted-foreground">
              {t("spend.dailyCap", {
                cap: formatUsd(summary.caps.dailyMicros),
              })}
            </StatCardFooter>
          </StatCard>
          <StatCard>
            <StatCardHeader>
              <StatCardLabel>{t("spend.remaining")}</StatCardLabel>
              <StatCardValue>{formatUsd(remaining)}</StatCardValue>
            </StatCardHeader>
            <StatCardFooter className="text-xs text-muted-foreground">
              {t("spend.totalCap", {
                cap: formatUsd(summary.caps.totalMicros),
              })}
            </StatCardFooter>
          </StatCard>
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("spend.rulesTitle")}</h2>
          <ul className="list-disc space-y-2 ps-5 text-sm text-muted-foreground">
            <li>
              {t("spend.rules.model", {
                model: model.displayName,
                input: model.costPerMInputTokens,
                output: model.costPerMOutputTokens,
              })}
            </li>
            <li>{t("spend.rules.hold")}</li>
            <li>
              {t("spend.rules.allowance", {
                allowance: formatUsd(PLANS.free.monthlyAllowance.amount),
              })}
            </li>
            <li>
              {t("spend.rules.search", {
                limit: searchDailyLimit(),
                fee: formatUsd(SEARCH_FEE_MICROS),
              })}
            </li>
            <li>{t("spend.rules.stop")}</li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("spend.daysTitle")}</h2>
          {summary.days.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("spend.noDays")}</p>
          ) : (
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("spend.day")}</TableHead>
                    <TableHead className="text-right">
                      {t("spend.spent")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.days.map((day) => (
                    <TableRow key={day.day}>
                      <TableCell>{day.day}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatUsd(day.spentMicros)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
