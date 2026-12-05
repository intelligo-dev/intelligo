import { defineDynamic, defineInstructions } from "eve/instructions";

import { actorOf, callApp } from "../lib/app";

/** What the founder told onboarding, so the partner opens with it instead of asking. */
export default defineDynamic({
  events: {
    "session.started": async (_event, ctx) => {
      const { context } = (await callApp(
        actorOf(ctx),
        "/api/partner/founder"
      )) as {
        context?: string;
      };
      return context ? defineInstructions({ content: context }) : null;
    },
  },
});
