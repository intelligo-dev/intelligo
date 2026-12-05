# AGENTS.md

This app is built on [Intelligo](https://intelligo.dev): the
`@intelligo-dev/*` packages provide accounts, workspaces, billing,
credits, metered model runs and the chat transport; the pages came from
its registry as source you own. The rules below keep an upgrade from
undoing your work. They are for coding agents and people alike.

## What is whose

- `intelligo.manifest.json` lists every file the CLI wrote. A file it
  lists as installed from the registry is replaced by `intelligo sync`.
  Do not edit one: change the seam it reads instead.
- Seams are yours and a sync keeps them: `lib/*-config.ts(x)`,
  `lib/chat-model.ts`, `lib/chat-renderers.tsx`,
  `lib/workspace-bootstrap.ts`, the files under `messages/`. Their
  contracts are in `lib/seams/`.
- `lib/intelligo.ts` is the composition root: plans, prices, handlers
  and adapters are registered there and nowhere else.
- `lib/db/schema.ts` holds your tables. The framework's tables are its
  own: never write a migration against them.
- Nothing under `node_modules/@intelligo-dev` is patched or copied in.

## Rules that are easy to break

- Every query on your own tables filters by `workspaceId` (and `userId`
  where the row is private to one person).
- A Server Action or Route Handler checks who is calling first
  (`requireWorkspace`, `requireRole`), then calls a service. Logic lives
  in the service.
- A model call that costs money goes through the execution boundary
  (`executions` in `lib/intelligo.ts`), so it is admitted, metered and
  settled. Do not call a provider SDK around it.
- A model id used anywhere is one registered in `lib/intelligo.ts`.
- User-visible text lives in `messages/<locale>/`, the same keys in
  every locale.
- Secrets live in `.env.local`, which is not committed.

## Commands

```sh
docker compose up -d       # the local database
pnpm db:migrate            # the framework's tables, then yours
pnpm dev
pnpm exec intelligo doctor # what is missing or misconfigured
pnpm exec intelligo sync   # bring installed pages up to the release
pnpm exec intelligo upgrade # the plan for moving to a new version
```

After changing a table in `lib/db/schema.ts`: `pnpm db:generate`, then
`pnpm db:migrate`.

Guides: https://intelligo.dev/docs — a text index for agents is at
https://intelligo.dev/llms.txt.
