/**
 * The contract of the chat seam: what `lib/chat-config.tsx` may set.
 *
 * It arrives with the chat item and a sync keeps it current, so the
 * seam can gain a field without an app's own `chat-config.tsx` being
 * touched. The seam file holds one thing, the product's values.
 */

import type { ComponentType } from "react";
import type { UIMessage } from "ai";

/** Props passed to a consumer-bound `headerRight` component. */
export interface ChatHeaderRightProps {
  conversationId: string;
}

export interface ChatAgentIdentity {
  /** Stable id for the agent this chat surface represents. */
  id?: string;
  /** Display name. Falls back to this item's translated default when omitted. */
  name?: string;
  /** A short icon or emoji shown beside the name. */
  icon?: string;
}

export interface ChatAttachmentsConfig {
  /** Media types the composer accepts, e.g. `["image/png", "application/pdf"]`. */
  accept: string[];
  maxFiles?: number;
  /** In bytes. */
  maxBytes?: number;
  /**
   * `inline` (default): files travel in the message as data URLs.
   * `stored`: files upload to `/api/chat/upload` first and the message
   * carries their app URL — bind a storage adapter and mount the two
   * routes (see `@intelligo-dev/chat`'s `createChatUploadHandler`).
   */
  mode?: "inline" | "stored";
  /** Where the composer uploads in `stored` mode. Default `/api/chat/upload`. */
  uploadUrl?: string;
}

export interface ChatCommand {
  /** Typed after `/`, e.g. `"summarize"`. */
  id: string;
  /** Message key for the label shown in the picker. */
  labelKey: string;
  /** Message key for a one-line description. */
  descriptionKey?: string;
  /** Text to put in the composer in place of `/id`. */
  insert?: string;
  /** Or run something — send a message, open a dialog. */
  run?: (context: {
    conversationId: string;
    setText: (text: string) => void;
    send: (text: string) => void;
  }) => void;
}

export interface ChatMention {
  id: string;
  label: string;
  description?: string;
  /** Grouped in the picker under this heading (a message key). */
  groupKey?: string;
}

export interface ChatMentionsConfig {
  /** Default `@`. */
  trigger?: string;
  search: (query: string) => Promise<ChatMention[]> | ChatMention[];
}

export interface ChatConfig {
  /** Identity shown in the conversation header. Omit for the default "Assistant" label. */
  agent?: ChatAgentIdentity;
  /**
   * Conversation-starter prompts, as message keys resolved against the
   * app's whole message tree: `"support.starters.refund"`.
   */
  starters?: string[];
  /** Rendered on the right side of the conversation header. */
  headerRight?: ComponentType<ChatHeaderRightProps>;
  /** What the composer lets the reader attach. Unset: no attachments. */
  attachments?: ChatAttachmentsConfig;
  /** Slash commands the composer offers. */
  commands?: ChatCommand[];
  /** The `@` picker. */
  mentions?: ChatMentionsConfig;
  /**
   * URL prefixes images in a reply may load from, e.g.
   * `https://cdn.example.com/`. None by default: an image URL fetches on
   * render, and a reply can be steered by what the model read.
   */
  imageHosts?: string[];
  /**
   * URL prefixes links in a reply may point at, e.g.
   * `https://docs.example.com/`. Unset: any http(s) address. A product
   * whose model reads pages it does not control can name the hosts it
   * trusts, so a link a page planted shows as text.
   */
  linkHosts?: string[];
  /**
   * Auto-continuation predicate, passed straight to `useChat`'s
   * `sendAutomaticallyWhen`. Default: continue when the reader answered
   * an approval, or when a card supplied a client-side tool's result.
   * A turn that ends on a server-run tool (a card waiting for a click)
   * is not re-sent.
   */
  sendAutomaticallyWhen?: (options: {
    messages: UIMessage[];
  }) => boolean | PromiseLike<boolean>;
}

/**
 * Checks a chat config against the contract and returns it as written.
 * The seam calls it so that its values are held to the contract this
 * file carries, whichever release wrote the seam.
 */
export function defineChatConfig(config: ChatConfig): ChatConfig {
  return config;
}
