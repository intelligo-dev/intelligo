"use client";

/**
 * The line under a reply the transport ended before the model did. A
 * tool loop is held a step at a time; when the next step's hold is
 * refused the reply ends with the steps it took, and without this line
 * it reads as finished, or broken. It says whose limit was met: the
 * workspace's balance, which the reader can top up, or the deployment's
 * spend cap, which they cannot.
 */

import { useTranslations } from "next-intl";

import type { ChatMessageMetadata } from "@intelligo-dev/chat/client";

/** Refusals the workspace lifts by paying. */
const BALANCE = new Set([
  "insufficient_credits",
  "allowance_depleted",
  "hold_not_active",
]);

/** `metadata` is a message's own, which the AI SDK types as unknown. */
export function StoppedNote({ metadata }: { metadata: unknown }) {
  const t = useTranslations("chat");
  const finished = metadata as ChatMessageMetadata | undefined;
  if (finished?.stopReason !== "hold_refused") return null;
  const code = finished.stopCode;
  const key =
    code === "spend_cap_reached"
      ? "message.stopped.spendCap"
      : code !== undefined && BALANCE.has(code)
        ? "message.stopped.balance"
        : "message.stopped.other";
  return (
    <p data-slot="message-stopped" className="text-xs text-muted-foreground">
      {t(key)}
    </p>
  );
}
