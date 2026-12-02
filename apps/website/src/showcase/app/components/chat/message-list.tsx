"use client";

/**
 * The conversation viewport. A reader-aware scroller follows streamed
 * output at the live edge and lets go the moment the reader scrolls up;
 * on the page it also draws a preview rail for jumping between turns.
 */

import { useTranslations } from "use-intl";
import type { FileUIPart, UIMessage } from "ai";

import { MessageScroller } from "@showcase/components/ui/ai-message-scroller";
import { ReasoningText } from "@showcase/components/ui/ai-reasoning-text";
import { Button } from "@showcase/components/ui/button";
import { Spinner } from "@showcase/components/ui/spinner";
import { useIsMobile } from "@showcase/hooks/use-mobile";
import type { ToolRendererActions } from "@showcase/lib/chat-renderers";
import { Message, type MessageVersion } from "./message";
import type { MessageVote } from "./message-actions";

interface MessageListProps {
  conversationId: string;
  messages: UIMessage[];
  isStreaming: boolean;
  /**
   * A message was sent and no part of its reply has arrived: the server
   * is admitting the turn. A row says so until the reply has its own.
   */
  pending?: boolean;
  /** The runtime's transient status line, shown under the streaming reply. */
  statusLabel?: string | null;
  readOnly?: boolean;
  votes?: Record<string, MessageVote>;
  versionOf?: (messageId: string) => MessageVersion | null;
  onRegenerate?: (messageId: string) => void;
  onEdit?: (messageId: string, text: string, files: FileUIPart[]) => void;
  toolActions?: ToolRendererActions;
  /** Narrower measure for a panel or widget. */
  compact?: boolean;
  /** Set when messages precede the first one shown: loads the page before. */
  earlier?: { onLoad: () => void; loading: boolean };
}

export function MessageList({
  conversationId,
  messages,
  isStreaming,
  pending = false,
  statusLabel = null,
  readOnly = false,
  votes = {},
  versionOf,
  onRegenerate,
  onEdit,
  toolActions,
  compact = false,
  earlier,
}: MessageListProps) {
  const t = useTranslations("chat");
  // The rail is for a pointer: on a phone it only sits on the text.
  const isMobile = useIsMobile();
  // Sending brings the reader back to the end, even from far up.
  const lastUserId = messages.findLast(
    (message) => message.role === "user"
  )?.id;
  // The reply has no row yet: the last message is still the reader's.
  const awaitingReply =
    pending && messages[messages.length - 1]?.role === "user";

  return (
    <MessageScroller
      className="min-h-0 flex-1"
      busy={isStreaming || awaitingReply}
      anchor={lastUserId}
      scrollToEndLabel={t("list.scrollToEnd")}
      label={t("list.label")}
      navigation={compact || isMobile ? undefined : "rail"}
      navigationLabel={t("list.navigation")}
      navigationItemLabel={(sender, index, total) =>
        t("list.navigationItem", { sender, index, total })
      }
      emptyPreviewLabel={t("list.emptyPreview")}
      // The rail's gutter on the right is matched on the left, so the
      // column centres on the composer, and its text is the composer's
      // width (48rem inside this padding).
      viewportClassName={compact ? undefined : "md:px-10"}
      contentClassName={
        compact
          ? "flex w-full flex-col gap-4 px-3 py-4"
          : "mx-auto flex w-full max-w-200 flex-col gap-6 px-4 py-6"
      }
    >
      {earlier ? (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={earlier.loading}
            aria-busy={earlier.loading || undefined}
            onClick={earlier.onLoad}
          >
            {earlier.loading ? <Spinner data-icon="inline-start" /> : null}
            {t("list.showEarlier")}
          </Button>
        </div>
      ) : null}
      {messages.map((message, index) => (
        <Message
          key={message.id}
          conversationId={conversationId}
          message={message}
          isLastMessage={index === messages.length - 1}
          isStreaming={isStreaming}
          statusLabel={index === messages.length - 1 ? statusLabel : null}
          readOnly={readOnly}
          vote={votes[message.id] ?? null}
          version={versionOf?.(message.id) ?? null}
          onRegenerate={onRegenerate}
          onEdit={onEdit}
          toolActions={toolActions}
        />
      ))}
      {awaitingReply ? (
        <div role="status" data-slot="message-pending">
          <ReasoningText
            phrases={[statusLabel ?? t("message.thinking")]}
            suffix=""
            variant="swap"
            className="text-sm text-muted-foreground"
          />
        </div>
      ) : null}
    </MessageScroller>
  );
}
