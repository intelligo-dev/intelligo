import { ImageResponse } from "next/og";

import { getSharedIdea } from "@/lib/ideas/service";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "An idea card from Idea Partner";

const VERDICT_COLOR = {
  go: "#16a34a",
  pivot: "#d97706",
  kill: "#dc2626",
} as const;

/** The card a shared link unfurls into: verdict, score, title, one line. */
export default async function Image({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const idea = await getSharedIdea(token);
  const title = idea?.title ?? "Idea Partner";
  const oneLiner = idea?.oneLiner ?? "Pressure-test an AI SaaS idea.";
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: "#0b0b0f",
        color: "#f4f4f5",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 28 }}
      >
        {idea && (
          <div
            style={{
              display: "flex",
              padding: "6px 18px",
              borderRadius: 999,
              background: VERDICT_COLOR[idea.verdict],
              color: "#fff",
              textTransform: "uppercase",
              letterSpacing: 2,
            }}
          >
            {idea.verdict}
          </div>
        )}
        {idea && (
          <div
            style={{ display: "flex", color: "#a1a1aa" }}
          >{`Score ${idea.score}/100`}</div>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            display: "flex",
            fontSize: 64,
            fontWeight: 700,
            lineHeight: 1.1,
          }}
        >
          {title}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 30,
            color: "#a1a1aa",
            lineHeight: 1.35,
          }}
        >
          {oneLiner}
        </div>
      </div>
      <div style={{ display: "flex", fontSize: 26, color: "#71717a" }}>
        💡 Idea Partner · built on Intelligo
      </div>
    </div>,
    size
  );
}
