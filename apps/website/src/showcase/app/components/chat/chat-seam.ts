/**
 * The chat seam as the chat's own components read it: the product's
 * `chatConfig`, held to the contract this release carries
 * (`lib/seams/chat.ts`). A seam written before a field existed is still
 * a valid config, and reads here with that field unset.
 */

import { chatConfig as configured } from "@showcase/lib/chat-config";
import type { ChatConfig } from "@showcase/lib/seams/chat";

export const chatConfig: ChatConfig = configured;
