"use client";

/**
 * The caller's own memories: what the assistant kept from earlier
 * conversations beyond facts, with per-memory delete.
 *
 * A kind is one of core's closed list (`USER_MEMORY_KINDS`), named in
 * this item's messages; one the messages lack shows its slug in Title
 * Case. Deletion is optimistic, as a fact's is: the row goes at once,
 * the `deleteMemory` action records it in the audit trail, and a
 * deletion the server refuses puts the row back and says why.
 */

import { useState, useTransition } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@showcase/components/ui/alert-dialog";
import { Button } from "@showcase/components/ui/button";
import { deleteMemory, type MemoryRow } from "@showcase/actions/privacy";

function titleCase(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function MemoryList({
  initialMemories,
}: {
  initialMemories: MemoryRow[];
}) {
  const t = useTranslations("privacy-settings");
  const format = useFormatter();
  const kindLabel = (kind: string) => {
    const key = `memoryList.kinds.${kind}`;
    return t.has(key) ? t(key) : titleCase(kind);
  };
  const [memories, setMemories] = useState(initialMemories);
  const [pending, startTransition] = useTransition();
  // The memory a deletion is being asked about, and whether the
  // question is on screen.
  const [confirming, setConfirming] = useState<MemoryRow | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  function handleDelete(memoryId: string) {
    const index = memories.findIndex((memory) => memory.id === memoryId);
    const removed = memories[index];
    if (!removed) return;
    setMemories((current) => current.filter((m) => m.id !== memoryId));
    startTransition(async () => {
      const result = await deleteMemory(memoryId).catch(() => null);
      if (result?.success) return;
      setMemories((current) => {
        if (current.some((memory) => memory.id === memoryId)) return current;
        const next = [...current];
        next.splice(Math.min(index, next.length), 0, removed);
        return next;
      });
      toast.error(result?.error ?? t("errors.somethingWentWrong"));
    });
  }

  if (memories.length === 0) {
    return (
      <div className="rounded-md border border-dashed px-6 py-10 text-center">
        <p className="text-sm font-medium">{t("memoryList.empty")}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("memoryList.emptyHint")}
        </p>
      </div>
    );
  }

  return (
    <div>
      <ul className="divide-y divide-border rounded-lg border">
        {memories.map((memory) => (
          <li
            key={memory.id}
            className="flex items-start justify-between gap-3 px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm break-words">{memory.content}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("memoryList.metaLine", {
                  kind: kindLabel(memory.kind),
                  date: format.dateTime(new Date(memory.createdAt), {
                    dateStyle: "medium",
                  }),
                })}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setConfirming(memory);
                setConfirmOpen(true);
              }}
              className="size-7 shrink-0 p-0"
              aria-label={t("memoryList.deleteAria")}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>

      {/* A deletion cannot be undone, and its button is a small icon. */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("memoryList.deleteDialog.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("memoryList.deleteDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* The memory outlives `confirmOpen`, so it stays while the dialog exits. */}
          {confirming ? (
            <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm break-words">
              {confirming.content}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t("memoryList.deleteDialog.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false);
                if (confirming) handleDelete(confirming.id);
              }}
            >
              {t("memoryList.deleteDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
