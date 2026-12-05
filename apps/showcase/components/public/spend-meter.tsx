import { getTranslations } from "next-intl/server";

import { Progress } from "@/components/ui/progress";
import { Link } from "@/i18n/navigation";
import type { SpendSummary } from "@/lib/budget";
import { formatUsd } from "@/lib/ideas/format";

/** The demo's whole model bill against its cap, from the spend ledger. */
export async function SpendMeter({ summary }: { summary: SpendSummary }) {
  const t = await getTranslations("site");
  const share = summary.caps.totalMicros
    ? Math.min(100, (summary.totalMicros / summary.caps.totalMicros) * 100)
    : 0;
  return (
    <Link
      href="/spend"
      className="block rounded-xl border bg-card p-4 text-sm transition-colors hover:bg-muted/40"
    >
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-medium">{t("spend.meterTitle")}</span>
        <span className="tabular-nums">
          {t("spend.ofCap", {
            spent: formatUsd(summary.totalMicros),
            cap: formatUsd(summary.caps.totalMicros),
          })}
        </span>
      </div>
      <Progress
        value={share}
        className="mt-3 h-1.5"
        aria-label={t("spend.meterTitle")}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        {t("spend.today", {
          spent: formatUsd(summary.todayMicros),
          cap: formatUsd(summary.caps.dailyMicros),
        })}
      </p>
    </Link>
  );
}
