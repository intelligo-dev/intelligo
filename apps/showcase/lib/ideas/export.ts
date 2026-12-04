import type { BuildMap } from "./build-map";
import { cardToMarkdown, type IdeaCard } from "./card";

/**
 * The card as a PLAN.md to drop into a new repository: the card, then the
 * build plan, written so a coding agent can start from it.
 */
export function planMarkdown(card: IdeaCard, map: BuildMap): string {
  return [
    cardToMarkdown(card).trimEnd(),
    "",
    "## Build on Intelligo",
    "",
    `Framework ${map.frameworkVersion}. Start with:`,
    "",
    "```bash",
    ...map.commands,
    "```",
    "",
    "### Registry pages",
    "",
    ...map.items.map((item) => `- \`${item.name}\` — ${item.title}`),
    "",
    "### Seams to configure",
    "",
    ...(map.seams.length > 0
      ? map.seams.map((seam) => `- \`${seam.file}\` — ${seam.purpose}`)
      : ["- —"]),
    "",
    "### What you write",
    "",
    ...map.youWrite.map((line) => `- ${line}`),
    "- The MVP scope above, as tools your agent calls",
    "",
    "Installed pages are used verbatim; product variance goes through the seams.",
    "",
  ].join("\n");
}

/** A file name for the plan, from the card's title. */
export function planFileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${slug || "idea"}-PLAN.md`;
}
