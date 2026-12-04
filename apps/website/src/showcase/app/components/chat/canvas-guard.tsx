"use client";

/**
 * What stands between an unsaved edit in the canvas and whatever would
 * drop it. Closing the canvas, opening another document and leaving the
 * page all replace the document on screen; while it holds an edit that
 * was never saved, each asks first, and the reader saves, discards or
 * goes on editing.
 *
 * The workspace owns it: the canvas reports whether it holds an edit
 * (`setDirty`) and how to save one (`saveRef`), and every action that
 * would replace the document goes through `run`.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "use-intl";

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

export interface CanvasGuard {
  /** The canvas holds an edit that was never saved. */
  dirty: boolean;
  /** The same, read at call time: for a callback that outlives a render. */
  isDirty: () => boolean;
  setDirty: (dirty: boolean) => void;
  /** Saves the edit; resolves false when the save was refused. Set by the canvas. */
  saveRef: React.RefObject<(() => Promise<boolean>) | null>;
  /** Runs `action` now, or once the reader has saved or discarded the edit. */
  run: (action: () => void) => void;
  /** The question, to render once beside the canvas. */
  dialog: ReactNode;
}

export function useCanvasGuard(): CanvasGuard {
  const t = useTranslations("chat");
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const saveRef = useRef<(() => Promise<boolean>) | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [saving, setSaving] = useState(false);

  const setDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirtyState(next);
  }, []);
  const isDirty = useCallback(() => dirtyRef.current, []);

  const run = useCallback((action: () => void) => {
    if (dirtyRef.current) setPending(() => action);
    else action();
  }, []);

  // The browser asks in its own words; a page may only say that it
  // wants the question asked.
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  function discard() {
    const action = pending;
    setPending(null);
    setDirty(false);
    action?.();
  }

  async function saveFirst() {
    const action = pending;
    setSaving(true);
    let saved = false;
    try {
      saved = (await saveRef.current?.()) ?? false;
    } finally {
      setSaving(false);
      setPending(null);
    }
    // A refused save has said why; the edit is still there to try again.
    if (!saved) return;
    setDirty(false);
    action?.();
  }

  const dialog = (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && !saving) setPending(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("canvas.unsaved.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("canvas.unsaved.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>
            {t("canvas.unsaved.keep")}
          </AlertDialogCancel>
          <Button
            type="button"
            variant="outline"
            onClick={discard}
            disabled={saving}
          >
            {t("canvas.unsaved.discard")}
          </Button>
          <AlertDialogAction
            onClick={(event) => {
              // Stays open until the save answers.
              event.preventDefault();
              void saveFirst();
            }}
            disabled={saving}
            aria-busy={saving || undefined}
          >
            {t("canvas.unsaved.save")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { dirty, isDirty, setDirty, saveRef, run, dialog };
}
