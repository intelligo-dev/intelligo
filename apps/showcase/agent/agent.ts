import { defineAgent, defineDynamic } from "eve";
import { anthropic } from "eve/models/anthropic";

import { AGENT_MODEL_ID, AGENT_MODEL_IDS } from "@/lib/models";

/**
 * The partner, on Anthropic directly (`ANTHROPIC_API_KEY`). Only the
 * structured-output calls — the card writer and the search — go through
 * OpenRouter, inside the app's tool route.
 *
 * No default tools: no sandbox or shell, and the web is searched by the
 * app's `webSearch`, which is metered and capped.
 *
 * The model is the one the chat route admitted the turn on, which it
 * signs into the caller's token (`lib/agents/eve-turn.ts`); the latest
 * caller is `auth.current`. Picked per model step, the only scope that
 * may return a provider object rather than a Gateway id. Haiku runs
 * without reasoning, since this is conversation and reasoning bills as
 * output; Sonnet and Opus 5.5 cannot turn thinking off, so they think at
 * low effort.
 */
const known = new Set<string>(AGENT_MODEL_IDS);

export default defineAgent({
  model: defineDynamic({
    events: {
      "step.started": (_event, ctx) => {
        const wanted = ctx.session.auth.current?.attributes.model;
        const id =
          typeof wanted === "string" && known.has(wanted)
            ? wanted
            : AGENT_MODEL_ID;
        return {
          model: anthropic(id),
          reasoning:
            id === AGENT_MODEL_ID ? ("none" as const) : ("low" as const),
          // Compacts before Haiku's prompt passes its cheaper rate card.
          modelContextWindowTokens: 100_000,
        };
      },
    },
  }),
  defaultTools: false,
});
