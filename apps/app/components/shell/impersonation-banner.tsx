import { getTranslations } from "next-intl/server";

import { stopImpersonationAction } from "@/actions/impersonation";
import { Button } from "@/components/ui/button";

export async function ImpersonationBanner({ name }: { name: string }) {
  const t = await getTranslations("app-shell");
  return (
    <div
      role="status"
      data-slot="impersonation-banner"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-muted px-4 py-2 text-sm text-foreground"
    >
      <p>{t("impersonation.acting", { name })}</p>
      <form action={stopImpersonationAction}>
        <Button type="submit" size="sm" variant="outline">
          {t("impersonation.stop")}
        </Button>
      </form>
    </div>
  );
}
