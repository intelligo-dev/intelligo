# film

The project film — 92 seconds, silent, rendered with Remotion. It plays
muted wherever it is embedded (the README, the homepage), so the story is
carried by the line at the bottom of the frame. The stage is the
registry's own shell, chat, canvas, approval card and credit banner
(`src/ui`, see `scripts/sync-ui.mjs`), not drawings of them, and
everything it shows was recorded from a real app.

## The trial it replays

`src/data/trial.json` is one recorded session: an app scaffolded with
`intelligo create --all` (1.3.0-next.2), its chat bound to
`anthropic/claude-haiku-5-5` and an idea-validation agent with eight
tools (a plan, a market search, an idea card, unit economics, a landing
page and an approval-gated publish). The file is that conversation's
stored parts and the workspace's executions, exported from the app's
database. The film replays the parts in order, and every price, token
count and hold on screen is a row of it. The 402 and the out-of-credits
banner are the same app with its Free allowance lowered; the terminal
lines are what `create` printed.

## The script

Product first, then who wrote what, one command, five proofs, three
products and the close. `src/film/script.ts` is the source; this table
is its reading copy.

| #   | Seconds | On the stage                                                         | The line                                                                                                                                           |
| --- | ------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | 0–16    | A pitch, the plan, sources, the idea card, the sheet, a landing page | _Pitch it an idea._ → _It plans, researches and cites its sources._ → _Then it builds the landing page._ → _Every token of it metered and billed._ |
| 02  | 16–26   | The agent's one file beside what it needed around it                 | _Its builder wrote one thing: the agent._ → _Everything around it came from Intelligo._                                                            |
| 03  | 26–36   | `create --all`, every page installed, `sync --check`, the dashboard  | _Every page, as your own source._ → _Running before you add a model key._                                                                          |
| 04  | 36–43   | `publishIdea` waits on the approval card; Allow                      | _Tools that act wait for a human._                                                                                                                 |
| 05  | 43–51   | The usage page: a run held at its worst case, then settled           | _Held at its worst case._ → _Charged what it actually cost._                                                                                       |
| 06  | 51–59   | The 402, the credit banner, the pricing page                         | _Out of credits? The model is never called._ → _The upgrade is._                                                                                   |
| 07  | 59–67   | The admin console's revenue page: provider cost, charged, margin     | _What the model cost you. What they paid. Your margin._                                                                                            |
| 08  | 67–75   | `lib/chat-config.tsx` edited, the header renamed, `sync --check`     | _Make it yours in config you own._ → _Upgrades never overwrite it._                                                                                |
| 09  | 75–85   | One framework, three products: English, Mongolian, English           | _Same framework. Your agent._                                                                                                                      |
| 10  | 85–92   | The closing card, with the `create` command                          | _You build the agent. Intelligo is everything around it._                                                                                          |

Scene 01 stands alone as the short cut, which is what the repository
README autoplays (see "After rendering").

Everything on screen exists today; a beat that needs a feature the
framework does not have does not go in the film.

Not published, and no CI job renders it — rendering is a maintainer's
step. Its `out/` (rendered video) and `build/` (bundled) directories are
gitignored.

## Commands

```bash
pnpm --filter film dev          # Remotion Studio — scrub the timeline, inspect any frame
pnpm --filter film render       # renders out/film-light.mp4
pnpm --filter film render:dark  # renders out/film-dark.mp4
pnpm --filter film lint
pnpm --filter film type-check
```

Both renders come from the same composition (`id="Film"`) — `theme` is a
render prop (`--props={"theme":"..."}`), not two separate compositions.

## After rendering

`out/` is gitignored; what ships is the copy under
`apps/website/public/film/`, which `SITE.film` (`apps/website/src/lib/site.ts`)
points the homepage at — the light render on the light theme, the dark
one on the dark — and which the repository README links its teaser from.
After a re-render, refresh all of it:

```bash
for t in light dark; do
  cp tools/film/out/film-$t.mp4 apps/website/public/film/film-$t.mp4
  ffmpeg -y -ss 15 -i tools/film/out/film-$t.mp4 -frames:v 1 -q:v 4 apps/website/public/film/poster-$t.jpg
  ffmpeg -y -t 16 -i tools/film/out/film-$t.mp4 -vf "fps=8,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" apps/website/public/film/teaser-$t.gif
done
```

The poster is the end of scene 01 (the landing page the agent built,
and what the turn was held and charged), so the still already shows the
product; the teaser GIF is scene 01, the README's autoplaying cut. The
homepage's chapter buttons and captions read `apps/website/src/lib/film.ts`
and `apps/website/public/film/film.en.vtt`; a script change moves all
three, and `tests/architecture/docs.test.ts` holds them to `script.ts`.

## Data

`src/data/trial.json` is a recording, not a live page: re-record it from
a fresh trial when the story needs a refresh. Scaffold an app with
`intelligo create --all`, bind a registered model in `lib/chat-model.ts`,
give `lib/chat-server-config.ts` the agent's tools, run the conversation,
then export its `messages` and the workspace's `executions` rows.

## Design tokens

`src/index.css` carries the light _and_ dark halves of the token
contract (`apps/website/src/styles/global.css` — the same CSS `shadcn add
https://intelligo.dev/r/intelligo.json` writes into a consumer) and its
base rule. `Film`'s `theme` prop toggles a `dark` class on the
composition root, exactly the way the site stamps it on `<html>`. The
film is greyscale like the design system; the only colour is what the
product itself draws (the landing page, the success token on a charge).
