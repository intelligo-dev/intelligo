# Idea Partner

Pressure-test an AI SaaS idea before you spend a weekend on it.

Describe the idea and talk it through. A skeptical partner pushes on who
pays, how they solve it today and why you can win, checks who already
sells it, and — when you ask — writes a scored **idea card**: evidence
tagged as fact or assumption, competitors with sources, an MVP scope,
**unit economics priced on real model rates**, and the exact commands to
start building it. Cards live on an Ideas board you can share, export as a
`PLAN.md` and work on with co-founders.

It is also a complete SaaS built on [Intelligo](https://intelligo.dev):
sign-up, workspaces and teams, plans and checkout, metered credits, usage,
notifications, an admin console — installed from the framework's registry
and used as installed. The product code is the agent, its tools and the
ideas board.

## The bill is public

Every model call is metered, capped and published at `/spend` (and as JSON
at `/api/spend`).

- The partner talks on **Claude Haiku 5.5 through Anthropic**, as an
  [eve](https://eve.dev) agent; the card writer and the web search are
  structured-output calls on **Claude Haiku 5.5 through OpenRouter**. Both
  are $0.10 / $0.50 per million tokens. A full session — questions, a web
  search, the card, unit economics and a build plan — costs about
  **$0.01**; without the search about $0.005.
- **Spend caps across every workspace** (`lib/budget.ts`): before a turn
  runs, its worst case is held against a daily and a total cap under one
  lock; a turn that would cross either is refused, and on settlement the
  hold becomes what the turn cost. A web search's per-result fee is an
  execution of its own at a fixed price, resold at cost, so it lands on the
  workspace's ledger and the deployment cap alike. Stale holds are released
  by the maintenance cron.
- **Per-workspace allowance** comes from the framework's billing engine:
  $0.10 of credits a month at a 4× margin over provider cost. Plans add
  features, not model time; checkout runs in Stripe's test mode.

## What it shows

| Area                                                                                      | Where                                                                   |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Partner agent on eve: prompt, tools, auth; questions as cards                             | `agent/`, `lib/agents/eve-turn.ts`, `lib/agents/eve-auth.ts`            |
| The tools' work: grounded search, card writer, economics, build map                       | `lib/agents/partner.ts`, `app/api/partner`                              |
| Tool results in chat: idea card, unit-economics tiles, build plan                         | `components/ideas/tool-cards.tsx`, `lib/chat-renderers.tsx`             |
| Ideas board: server-paged table, facets, bulk moves, record panel                         | `app/[locale]/(app)/ideas`, `components/ideas/ideas-board.tsx`          |
| Idea detail: versions with diffs, activity from the audit log, sharing, PLAN.md export    | `components/ideas/idea-detail.tsx`, `app/api/ideas/[id]/export`         |
| Public pages: landing with gallery and spend meter, shared cards with OG images, the bill | `app/[locale]/page.tsx`, `app/[locale]/i/[token]`, `app/[locale]/spend` |
| Moderation for operators                                                                  | `app/[locale]/admin/moderation`                                         |
| Founder onboarding feeding the agent's context                                            | `lib/onboarding-steps.ts`, `lib/agents/founder-profile.ts`              |

## Run it

```bash
pnpm install
cp .env.example .env.local   # DATABASE_URL, BETTER_AUTH_SECRET; ANTHROPIC_API_KEY and OPENROUTER_API_KEY for the real models
pnpm db:migrate              # the framework's tables, then this app's
pnpm dev                     # the app, and the eve agent beside it (Node 24+)
```

Without `ANTHROPIC_API_KEY` the partner runs in the chat route on
OpenRouter; without either key it is a stub that asks one question and
writes an example card, so the whole flow works with no key and no cost.

```bash
pnpm test                    # unit tests
TEST_PG_URL=postgres://… pnpm test   # plus the database suites — on a database of their own:
                                     # the budget suite clears the spend tables
pnpm catalog                 # refresh the registry catalog after upgrading Intelligo
```

Make yourself an operator with `pnpm exec intelligo admin grant <email>`,
then `/admin` and `/admin/moderation`.

## Deploy

Vercel with Neon Postgres. Set the variables in `.env.example`, a 32+
character `CRON_SECRET`, and an email provider for production sign-ups.
`vercel.json` schedules the maintenance cron every five minutes (Vercel
Pro; on Hobby, call `/api/cron/maintenance` from your own scheduler).
