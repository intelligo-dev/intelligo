import { spendSummary } from "@/lib/budget";

/**
 * GET: the demo's model spend as JSON, for a README badge or anyone who
 * wants to check. Aggregates only; cached for a minute.
 */
export async function GET() {
  const summary = await spendSummary(30);
  return Response.json(
    {
      currency: "USD",
      spentUsd: summary.totalMicros / 1e6,
      todayUsd: summary.todayMicros / 1e6,
      capUsd: summary.caps.totalMicros / 1e6,
      dailyCapUsd: summary.caps.dailyMicros / 1e6,
      days: summary.days.map((d) => ({
        day: d.day,
        spentUsd: d.spentMicros / 1e6,
      })),
    },
    { headers: { "cache-control": "public, max-age=60, s-maxage=60" } }
  );
}
