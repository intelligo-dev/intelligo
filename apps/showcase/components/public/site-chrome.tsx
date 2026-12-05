import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/** Where the app's own source lives; the framework's repository until then. */
export const SOURCE_URL =
  process.env.NEXT_PUBLIC_SOURCE_URL ??
  "https://github.com/intelligo-dev/intelligo";

export async function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const t = await getTranslations("site");
  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur">
      <div className="container mx-auto flex h-14 items-center gap-6 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span aria-hidden>💡</span>
          {t("name")}
        </Link>
        <nav className="hidden items-center gap-4 text-sm text-muted-foreground sm:flex">
          <Link href="/#gallery" className="hover:text-foreground">
            {t("nav.gallery")}
          </Link>
          <Link href="/spend" className="hover:text-foreground">
            {t("nav.spend")}
          </Link>
          <Link href="/plans" className="hover:text-foreground">
            {t("nav.pricing")}
          </Link>
          <a
            href={SOURCE_URL}
            className="hover:text-foreground"
            rel="noreferrer"
          >
            {t("nav.source")}
          </a>
        </nav>
        <div className="ms-auto flex items-center gap-2">
          {signedIn ? (
            <Button size="sm" render={<Link href="/ideas" />}>
              {t("nav.openApp")}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" render={<Link href="/login" />}>
                {t("nav.signIn")}
              </Button>
              <Button size="sm" render={<Link href="/signup" />}>
                {t("cta.validateYours")}
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export async function SiteFooter() {
  const t = await getTranslations("site");
  return (
    <footer className="border-t">
      <div className="container mx-auto flex flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p>
          {t.rich("footer.builtWith", {
            link: (chunks) => (
              <a
                href="https://intelligo.dev"
                className="underline underline-offset-4 hover:text-foreground"
              >
                {chunks}
              </a>
            ),
          })}
        </p>
        <nav className="flex flex-wrap gap-4">
          <Link href="/legal/terms" className="hover:text-foreground">
            {t("footer.terms")}
          </Link>
          <Link href="/legal/privacy" className="hover:text-foreground">
            {t("footer.privacy")}
          </Link>
          <Link href="/legal/acceptable-use" className="hover:text-foreground">
            {t("footer.acceptableUse")}
          </Link>
          <Link href="/spend" className="hover:text-foreground">
            {t("nav.spend")}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
