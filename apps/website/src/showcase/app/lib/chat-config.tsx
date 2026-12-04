/**
 * Chat composition config — the consumer-owned extension point for
 * everything a product adds to the chat surface without editing an
 * installed component.
 *
 * Every field is optional — a fresh install ships this file with an
 * empty `chatConfig`, so the chat surface renders its baseline UI. The
 * contract, with what each field does, is `lib/seams/chat.ts`:
 *
 *  - `agent`: the identity shown in the conversation header — a
 *    name and optional icon/emoji. Omit it (the default) and the
 *    header falls back to this item's own translated "Assistant"
 *    label (`messages/en/chat.json`'s `agent.defaultName`). `name`
 *    and `icon` are plain strings rather than message keys because
 *    an agent's display name is product copy, not framework copy.
 *  - `starters`: conversation-starter prompts shown on an empty
 *    conversation, as *message keys* — not literal strings — resolved
 *    against your app's full message tree via next-intl's
 *    namespace-less `useTranslations()`. E.g. `"support.starters.refund"`
 *    resolves `t("support.starters.refund")` from your own
 *    `messages/<locale>/support.json`. Keeping this to keys is what
 *    keeps starters translatable without editing `chat-thread.tsx`.
 *  - `headerRight`: a component the header renders on its right side,
 *    next to the History/New/Delete controls — a progress indicator,
 *    an export button reading product state for `conversationId`.
 *  - `attachments`: what the composer lets the reader attach. Unset,
 *    the "+" control is hidden. Mirror the server's policy in
 *    `lib/chat-server-config.ts` (`attachments.accept`, `maxBytes`,
 *    `mode`): the composer keeps the reader from picking a file the
 *    route would refuse, and in `stored` mode uploads it first.
 *  - `commands`: slash commands the composer offers when a message
 *    starts with `/`. Each names a message key for its label and either
 *    inserts text or runs a callback.
 *  - `mentions`: an `@` picker — files, pages, knowledge bases — with a
 *    search you bind; the pick lands in the message as `@label` and in
 *    the turn's `body.mentions` for `resolveAgent`.
 *  - `imageHosts`, `linkHosts`: where a reply's images may load from
 *    and its links may point.
 *  - `sendAutomaticallyWhen`: an auto-continuation predicate, passed to
 *    `useChat`. Default: continue after tool results and after approval
 *    answers, which is what a tool loop and a gated tool need.
 *
 * Edit this file directly to point at your product's own components —
 * this is consumer-owned source, not a package import:
 *
 *   import { ExportReportButton } from "@showcase/components/support/export-report-button";
 *
 *   export const chatConfig = defineChatConfig({
 *     agent: { id: "support-assistant", name: "Support Assistant", icon: "🎧" },
 *     starters: ["support.starters.refund", "support.starters.shipping"],
 *     headerRight: ExportReportButton,
 *     attachments: { accept: ["image/png", "image/jpeg", "application/pdf"], maxBytes: 5_000_000 },
 *   });
 */

import { defineChatConfig } from "@showcase/lib/seams/chat";

export type {
  ChatAgentIdentity,
  ChatAttachmentsConfig,
  ChatCommand,
  ChatConfig,
  ChatHeaderRightProps,
  ChatMention,
  ChatMentionsConfig,
} from "@showcase/lib/seams/chat";

/**
 * Default chat configuration — a fresh install has no product identity,
 * starters, attachments or commands to add.
 */
export const chatConfig = defineChatConfig({});
