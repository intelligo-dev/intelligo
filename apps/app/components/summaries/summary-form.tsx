"use client";

/**
 * The form that starts a summary: a title, the text (typed, pasted or
 * read from a text file in the browser), and what it will cost, worked
 * out from the same numbers the job charges by.
 */

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Upload } from "lucide-react";

import { startSummary } from "@/actions/summaries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format-money";
import {
  SUMMARY_MAX_CHARS,
  SUMMARY_TITLE_MAX_CHARS,
  summaryPages,
  summaryPrice,
} from "@/lib/summary-config";

/** A file's name without its extension: the title it suggests. */
function titleFrom(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").slice(0, SUMMARY_TITLE_MAX_CHARS);
}

export function SummaryForm({
  onStarted,
}: {
  onStarted: (started: { id: string; title: string }) => void;
}) {
  const t = useTranslations("summaries");
  const format = useFormatter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const length = text.trim().length;
  const tooLong = length > SUMMARY_MAX_CHARS;
  const pages = summaryPages(text.trim());

  async function readFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setText(await file.text());
    if (!title.trim()) setTitle(titleFrom(file.name));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await startSummary({ title, text });
      if (!result.success) {
        setError(result.error);
        return;
      }
      onStarted({ id: result.data.id, title: title.trim() });
      setTitle("");
      setText("");
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("form.title")}</CardTitle>
        <CardDescription>{t("form.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <p
              id="summary-form-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="summary-title">{t("form.titleLabel")}</Label>
            <Input
              id="summary-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={SUMMARY_TITLE_MAX_CHARS}
              placeholder={t("form.titlePlaceholder")}
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="summary-text">{t("form.textLabel")}</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInput.current?.click()}
              >
                <Upload aria-hidden="true" />
                {t("form.chooseFile")}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".txt,.md,.markdown,.csv,text/plain,text/markdown"
                className="sr-only"
                tabIndex={-1}
                aria-label={t("form.chooseFile")}
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
            <Textarea
              id="summary-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={t("form.textPlaceholder")}
              className="min-h-40"
              aria-invalid={tooLong}
              aria-describedby="summary-cost"
              required
            />
            <p
              id="summary-cost"
              className={
                tooLong
                  ? "text-sm text-destructive"
                  : "text-sm text-muted-foreground"
              }
            >
              {tooLong
                ? t("form.tooLong", {
                    max: format.number(SUMMARY_MAX_CHARS),
                  })
                : length === 0
                  ? t("form.costHint", {
                      price: formatMoney(format, summaryPrice(1)),
                    })
                  : t("form.cost", {
                      pages,
                      price: formatMoney(format, summaryPrice(pages)),
                    })}
            </p>
          </div>

          <Button type="submit" disabled={isPending || tooLong}>
            {isPending && <Spinner aria-hidden="true" />}
            {isPending ? t("form.starting") : t("form.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
