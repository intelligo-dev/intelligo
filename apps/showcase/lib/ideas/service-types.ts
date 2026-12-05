import type { Verdict } from "./card";

/**
 * The vocabulary the board, the service and the schema share — kept apart
 * from them so a client component can import it without the database.
 */

export const IDEA_STAGES = [
  "exploring",
  "validated",
  "building",
  "killed",
] as const;
export type IdeaStage = (typeof IDEA_STAGES)[number];

/**
 * Who can read an idea: its workspace, anyone holding the link, or anyone
 * at all (listed in the gallery once an operator features it).
 */
export const IDEA_VISIBILITIES = ["workspace", "link", "public"] as const;
export type IdeaVisibility = (typeof IDEA_VISIBILITIES)[number];

export const IDEA_VERSION_SOURCES = ["chat", "manual", "research"] as const;
export type IdeaVersionSource = (typeof IDEA_VERSION_SOURCES)[number];

export const REPORT_REASONS = [
  "spam",
  "abuse",
  "personal_data",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const IDEA_SORTS = ["updated", "created", "score", "title"] as const;
export type IdeaSort = (typeof IDEA_SORTS)[number];

export type IdeaListQuery = {
  search?: string;
  stages?: IdeaStage[];
  verdicts?: Verdict[];
  sort?: IdeaSort;
  order?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};
