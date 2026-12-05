"use client";

import { EyeIcon, EyeOffIcon, StarIcon, StarOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { moderateIdea } from "@/actions/ideas";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Link, useRouter } from "@/i18n/navigation";

type Row = {
  id: string;
  title: string;
  oneLiner: string;
  visibility: string;
  featured: boolean;
  hidden: boolean;
  shareToken: string | null;
  score: number;
  openReports: number;
};

export function ModerationQueue({ rows }: { rows: Row[] }) {
  const t = useTranslations("ideas");
  const router = useRouter();
  const act = async (
    id: string,
    action: "hide" | "unhide" | "feature" | "unfeature"
  ) => {
    const result = await moderateIdea(id, action);
    if (result.success) {
      toast.success(t(`activity.idea.${action}`));
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t("moderation.empty")}</p>
    );
  }
  return (
    <div className="rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("board.title")}</TableHead>
            <TableHead>{t("moderation.state")}</TableHead>
            <TableHead className="text-right">
              {t("moderation.reports")}
            </TableHead>
            <TableHead className="text-right">{t("table.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="max-w-md">
                {row.shareToken ? (
                  <Link
                    href={`/i/${row.shareToken}`}
                    className="font-medium hover:underline"
                  >
                    {row.title}
                  </Link>
                ) : (
                  <span className="font-medium">{row.title}</span>
                )}
                <p className="line-clamp-1 text-xs text-muted-foreground">
                  {row.oneLiner}
                </p>
              </TableCell>
              <TableCell className="space-x-1">
                <StatusBadge>{t(`visibility.${row.visibility}`)}</StatusBadge>
                {row.featured && (
                  <StatusBadge status="success">
                    {t("moderation.featured")}
                  </StatusBadge>
                )}
                {row.hidden && (
                  <StatusBadge status="destructive">
                    {t("moderation.hidden")}
                  </StatusBadge>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.openReports > 0 ? (
                  <StatusBadge status="warning">{row.openReports}</StatusBadge>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell className="space-x-1 text-right whitespace-nowrap">
                {row.visibility === "public" && !row.hidden && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      act(row.id, row.featured ? "unfeature" : "feature")
                    }
                  >
                    {row.featured ? <StarOffIcon /> : <StarIcon />}
                    {row.featured
                      ? t("moderation.unfeature")
                      : t("moderation.feature")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={row.hidden ? "ghost" : "destructive"}
                  onClick={() => act(row.id, row.hidden ? "unhide" : "hide")}
                >
                  {row.hidden ? <EyeIcon /> : <EyeOffIcon />}
                  {row.hidden ? t("moderation.unhide") : t("moderation.hide")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
