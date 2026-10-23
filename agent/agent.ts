import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

import { AGENT_MODEL_ID } from "@/lib/models";

/**
 * The partner, on Anthropic directly (`ANTHROPIC_API_KEY`). Only the
 * structured-output calls — the card writer and the search — go through
 * OpenRouter, inside the app's tool route.
 *
 * No default tools: no sandbox or shell, and the web is searched by the
 * app's `webSearch`, which is metered and capped. Reasoning bills as
 * output and this is conversation, so it is off.
 */
export default defineAgent({
  model: anthropic(AGENT_MODEL_ID),
  reasoning: "none",
  defaultTools: false,
});
