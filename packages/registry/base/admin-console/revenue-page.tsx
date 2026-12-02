/**
 * Money in and money out. The summary tab: the deployment's billing
 * settings, revenue per currency, what the models cost, plans in force,
 * and which models and users cost the most. The payments tab: the
 * local-payment ledger, paged. The ledger tab: every usage record, paged,
 * each checked against the rate it was charged at.
 */

import {
  countUsageRecords,
  getPlanDistribution,
  getProviderCostTotal,
  getRevenue,
  getUsageByModel,
  getUsageByUser,
  listPayments,
  listUsageRecords,
} from "@intelligo-dev/admin";
import { getBillingSettings } from "@intelligo-dev/billing";
import { getTranslations } from "next-intl/server";

import { UrlTabs } from "@/components/admin/data-list";
import { PageTitle } from "@/components/admin/page-title";
import { Panel } from "@/components/admin/panel";
import {
  BillingSettingsForm,
  RevenueStats,
  UsageTables,
  type UsagePeriodChoice,
} from "@/components/admin/revenue";
import { PaymentList, UsageLedger } from "@/components/admin/revenue-lists";
import { settled } from "@/components/admin/settled";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { readListQuery, type ListSearchParams } from "@/lib/admin-list";
import { adminPage } from "@/lib/admin-page";

export const dynamic = "force-dynamic";

const TABS = ["summary", "payments", "ledger"] as const;
type Tab = (typeof TABS)[number];

export default async function AdminRevenuePage({
  searchParams,
}: {
  searchParams: Promise<ListSearchParams>;
}) {
  await adminPage("admin.revenue.viewed");
  const params = await searchParams;
  const tab: Tab = TABS.find((name) => name === params.tab) ?? "summary";
  const t = await getTranslations("admin-console.revenue");

  return (
    <>
      <PageTitle title={t("title")} description={t("description")} />
      <UrlTabs initial="summary">
        <TabsList>
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {t(`tabs.${name}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="space-y-6 pt-4">
          {tab === "summary" && (
            <Summary period={params.period === "all" ? "all" : "30d"} />
          )}
          {tab === "payments" && <Payments params={params} />}
          {tab === "ledger" && <Ledger params={params} />}
        </TabsContent>
      </UrlTabs>
    </>
  );
}

const USAGE_WINDOW_MS = 30 * 24 * 60 * 60_000;

async function Summary({ period }: { period: UsagePeriodChoice }) {
  const t = await getTranslations("admin-console.revenue");
  // The usage reads cover thirty days unless all of it is asked for:
  // unbounded, each scans every usage record there has ever been.
  const usagePeriod =
    period === "all" ? {} : { since: new Date(Date.now() - USAGE_WINDOW_MS) };
  const [settings, revenue, cost, plans, byModel, byUser] =
    await Promise.allSettled([
      getBillingSettings(),
      getRevenue(),
      getProviderCostTotal(usagePeriod),
      getPlanDistribution(),
      getUsageByModel(20, usagePeriod),
      getUsageByUser(20, usagePeriod),
    ]);
  return (
    <>
      <Panel title={t("settings.title")}>
        {settled(
          settings,
          (value) => (
            <BillingSettingsForm settings={value} />
          ),
          "admin-console.reads.billingSettings"
        )}
      </Panel>
      <RevenueStats
        revenue={revenue}
        cost={cost}
        plans={plans}
        period={period}
      />
      <UsageTables byModel={byModel} byUser={byUser} period={period} />
    </>
  );
}

async function Payments({ params }: { params: ListSearchParams }) {
  const query = readListQuery(params, { facets: ["status"] });
  const result = await listPayments({
    status: query.filters.status,
    limit: query.size,
    offset: query.offset,
  }).then(
    (value) => ({ status: "fulfilled" as const, value }),
    (reason: unknown) => ({ status: "rejected" as const, reason })
  );
  return settled(
    result,
    (page) => <PaymentList page={page} query={query} />,
    "admin-console.reads.payments"
  );
}

async function Ledger({ params }: { params: ListSearchParams }) {
  const query = readListQuery(params);
  const [records, total] = await Promise.allSettled([
    listUsageRecords(query.size, query.offset),
    countUsageRecords(),
  ]);
  return settled(
    records,
    (rows) => (
      <UsageLedger
        rows={rows}
        total={total.status === "fulfilled" ? total.value : rows.length}
        query={query}
      />
    ),
    "admin-console.reads.ledger"
  );
}
