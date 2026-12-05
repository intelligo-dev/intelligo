import { VERDICTS, type Verdict } from "./card";
import {
  IDEA_SORTS,
  IDEA_STAGES,
  type IdeaListQuery,
  type IdeaSort,
  type IdeaStage,
} from "./service-types";

/**
 * The board's state lives in the URL, so a filtered view can be linked,
 * refreshed and shared. Anything unrecognised falls back to the default.
 */

export type BoardParams = Required<
  Pick<
    IdeaListQuery,
    "search" | "stages" | "verdicts" | "sort" | "order" | "page" | "pageSize"
  >
> & { open: string | null };

const PAGE_SIZES = [25, 50, 100];

const list = <T extends string>(
  value: string | undefined,
  allowed: readonly T[]
) =>
  (value ?? "")
    .split(",")
    .filter((v): v is T => (allowed as readonly string[]).includes(v));

export function parseBoardParams(
  params: Record<string, string | string[] | undefined>
): BoardParams {
  const one = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const sort = one("sort");
  const page = Number(one("page"));
  const size = Number(one("size"));
  return {
    search: (one("q") ?? "").slice(0, 120),
    stages: list<IdeaStage>(one("stage"), IDEA_STAGES),
    verdicts: list<Verdict>(one("verdict"), VERDICTS),
    sort: (IDEA_SORTS as readonly string[]).includes(sort ?? "")
      ? (sort as IdeaSort)
      : "updated",
    order: one("order") === "asc" ? "asc" : "desc",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: PAGE_SIZES.includes(size) ? size : 25,
    open: one("open")?.slice(0, 64) || null,
  };
}

/** The query string for a board state; defaults are left out. */
export function boardSearch(params: BoardParams): string {
  const query = new URLSearchParams();
  if (params.search) query.set("q", params.search);
  if (params.stages.length) query.set("stage", params.stages.join(","));
  if (params.verdicts.length) query.set("verdict", params.verdicts.join(","));
  if (params.sort !== "updated") query.set("sort", params.sort);
  if (params.order !== "desc") query.set("order", params.order);
  if (params.page !== 1) query.set("page", String(params.page));
  if (params.pageSize !== 25) query.set("size", String(params.pageSize));
  if (params.open) query.set("open", params.open);
  const text = query.toString();
  return text ? `?${text}` : "";
}
