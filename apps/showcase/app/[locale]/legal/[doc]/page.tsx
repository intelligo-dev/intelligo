import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getAuthSession } from "@intelligo-dev/auth";

import { SiteFooter, SiteHeader } from "@/components/public/site-chrome";

const DOCS = ["terms", "privacy", "acceptable-use"] as const;
type Doc = (typeof DOCS)[number];
const KEY: Record<Doc, string> = {
  terms: "terms",
  privacy: "privacy",
  "acceptable-use": "acceptableUse",
};

type Params = { params: Promise<{ doc: string }> };

const isDoc = (doc: string): doc is Doc =>
  (DOCS as readonly string[]).includes(doc);

export function generateStaticParams() {
  return DOCS.map((doc) => ({ doc }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { doc } = await params;
  if (!isDoc(doc)) return {};
  const t = await getTranslations("legal");
  return { title: t(`${KEY[doc]}.title`) };
}

export default async function LegalPage({ params }: Params) {
  const { doc } = await params;
  if (!isDoc(doc)) notFound();
  const [t, session] = await Promise.all([
    getTranslations("legal"),
    getAuthSession().catch(() => null),
  ]);
  const sections = t.raw(`${KEY[doc]}.sections`) as {
    heading: string;
    body: string;
  }[];
  const operator =
    process.env.NEXT_PUBLIC_OPERATOR_NAME ?? t("defaultOperator");
  const contact = process.env.NEXT_PUBLIC_OPERATOR_CONTACT ?? "";

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader signedIn={Boolean(session)} />
      <main className="container mx-auto max-w-2xl flex-1 space-y-6 px-4 py-10">
        <h1 className="text-3xl font-semibold tracking-tight">
          {t(`${KEY[doc]}.title`)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("operatedBy", { operator })}
          {contact && ` · ${contact}`}
        </p>
        {sections.map((section) => (
          <section key={section.heading} className="space-y-2">
            <h2 className="font-semibold">{section.heading}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {section.body}
            </p>
          </section>
        ))}
      </main>
      <SiteFooter />
    </div>
  );
}
