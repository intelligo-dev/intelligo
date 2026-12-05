import type { MetadataRoute } from "next";

import { listGallery } from "@/lib/ideas/service";

const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

/** The public pages, and only the cards an operator featured. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const featured = await listGallery(200).catch(() => []);
  return [
    { url: base, changeFrequency: "daily", priority: 1 },
    { url: `${base}/spend`, changeFrequency: "daily" },
    { url: `${base}/plans`, changeFrequency: "monthly" },
    ...["terms", "privacy", "acceptable-use"].map((doc) => ({
      url: `${base}/legal/${doc}`,
      changeFrequency: "yearly" as const,
    })),
    ...featured
      .filter((idea) => idea.shareToken)
      .map((idea) => ({
        url: `${base}/i/${idea.shareToken}`,
        lastModified: idea.updatedAt,
      })),
  ];
}
