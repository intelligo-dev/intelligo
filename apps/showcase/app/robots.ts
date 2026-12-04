import type { MetadataRoute } from "next";

const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

/** Public pages are crawlable; the app, the API and shared links are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/spend", "/plans", "/legal/", "/i/"],
      disallow: ["/api/", "/admin", "/share/", "/ideas", "/chat", "/settings"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
