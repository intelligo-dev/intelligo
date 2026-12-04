export {
  createConversation,
  getConversation,
  listConversations,
  getConversationHistory,
  renameConversation,
  deleteConversation,
  deleteAllConversations,
  getMessages,
  saveMessages,
  upsertMessages,
  updateMessage,
  deleteTrailingMessages,
  updateConversationMetadata,
} from "./service";
export {
  voteMessage,
  getVotes,
  clearVote,
  VOTE_REASON_MAX_LENGTH,
  type MessageOrigin,
} from "./votes";
export {
  setConversationVisibility,
  setConversationSharing,
  conversationSharing,
  setConversationSharingResolver,
  conversationSharingFor,
  listSharedConversations,
  unshareConversation,
  getPublicConversation,
  getPublicMessages,
  shareRef,
} from "./sharing";
export type {
  ConversationSharing,
  ConversationSharingResolver,
  ConversationVisibility,
  SharedConversation,
} from "./sharing";
export { getMessage, getMessagesByIds, getRecentMessages } from "./history";

export {
  ConversationServiceError,
  isConversationServiceError,
  type ConversationServiceErrorCode,
} from "./errors";

export type {
  ConversationActor,
  Conversation,
  InsertConversation,
  Message,
  InsertMessage,
  Vote,
  InsertVote,
  ConversationMetadata,
} from "./types";
