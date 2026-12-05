import { PauseCircleIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { spendSummary } from "@/lib/budget";

/**
 * Above every app page once the demo's model budget is spent for the day
 * or for good, so a refused turn is never a surprise.
 */
export async function BudgetBanner() {
  const summary = await spendSummary(1).catch(() => null);
  if (!summary) return null;
  const totalSpent =
    summary.totalMicros + summary.heldMicros >= summary.caps.totalMicros;
  const todaySpent = summary.todayMicros >= summary.caps.dailyMicros;
  if (!totalSpent && !todaySpent) return null;
  const t = await getTranslations("ideas");
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b bg-warning/10 px-4 py-2 text-sm text-warning"
    >
      <PauseCircleIcon className="size-4 shrink-0" aria-hidden />
      <span>{totalSpent ? t("budget.total") : t("budget.today")}</span>
      <Link href="/spend" className="ms-auto underline underline-offset-4">
        {t("budget.see")}
      </Link>
    </div>
  );
}
