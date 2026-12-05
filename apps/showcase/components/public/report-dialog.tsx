"use client";

import * as React from "react";
import { FlagIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { reportIdea } from "@/actions/ideas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { REPORT_REASONS, type ReportReason } from "@/lib/ideas/service-types";

/** A reader flags a public card for an operator to review. */
export function ReportDialog({ token }: { token: string }) {
  const t = useTranslations("site");
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState<ReportReason>("spam");
  const [note, setNote] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  const submit = () =>
    startTransition(async () => {
      const result = await reportIdea(token, reason, note);
      if (result.success) {
        toast.success(t("report.sent"));
        setOpen(false);
        setNote("");
      } else {
        toast.error(result.error);
      }
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>
        <FlagIcon />
        {t("report.open")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("report.title")}</DialogTitle>
          <DialogDescription>{t("report.body")}</DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={reason}
          onValueChange={(v) => setReason(v as ReportReason)}
        >
          {REPORT_REASONS.map((value) => (
            <Label key={value} className="flex items-center gap-2 font-normal">
              <RadioGroupItem value={value} />
              {t(`report.reasons.${value}`)}
            </Label>
          ))}
        </RadioGroup>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder={t("report.notePlaceholder")}
          aria-label={t("report.notePlaceholder")}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("report.cancel")}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {t("report.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
