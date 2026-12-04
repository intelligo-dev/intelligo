/** USD micros for a reader: sub-cent amounts keep their significant digits. */
export function formatUsd(micros: number, locale = "en-US"): string {
  const dollars = micros / 1_000_000;
  const abs = Math.abs(dollars);
  const digits = abs === 0 ? 2 : abs < 0.01 ? 4 : abs < 1 ? 3 : 2;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.min(digits, 2),
    maximumFractionDigits: digits,
  }).format(dollars);
}

/** Basis points as a percentage, one decimal. */
export function formatBp(bp: number, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(bp / 10_000);
}

export const VERDICT_STATUS = {
  go: "success",
  pivot: "warning",
  kill: "destructive",
} as const;

export const STAGE_STATUS = {
  exploring: "info",
  validated: "success",
  building: "warning",
  killed: "neutral",
} as const;
