/**
 * The film's ten scenes: where each starts, in seconds, its title and
 * the lines a muted viewer reads in it. The homepage seeks by `at`, and
 * `public/film/film.en.vtt` carries the same lines as captions.
 * tests/architecture/docs.test.ts holds the starts, titles and lines to
 * the composition's timeline (tools/film/src/film/script.ts).
 */
export const FILM_SECONDS = 92;

export const FILM_CHAPTERS = [
  {
    n: "01",
    at: 0,
    title: "A product, working",
    line: "Pitch it an idea. It plans, researches and cites its sources. Then it builds the landing page. Every token of it metered and billed.",
  },
  {
    n: "02",
    at: 16,
    title: "Who wrote what",
    line: "Its builder wrote one thing: the agent. Everything around it came from Intelligo.",
  },
  {
    n: "03",
    at: 26,
    title: "One command",
    line: "Every page, as your own source. Running before you add a model key.",
  },
  {
    n: "04",
    at: 36,
    title: "Ask first",
    line: "Tools that act wait for a human.",
  },
  {
    n: "05",
    at: 43,
    title: "Every run priced",
    line: "Held at its worst case. Charged what it actually cost.",
  },
  {
    n: "06",
    at: 51,
    title: "Never unpaid",
    line: "Out of credits? The model is never called. The upgrade is.",
  },
  {
    n: "07",
    at: 59,
    title: "Your margin",
    line: "What the model cost you. What they paid. Your margin.",
  },
  {
    n: "08",
    at: 67,
    title: "Yours to change",
    line: "Make it yours in config you own. Upgrades never overwrite it.",
  },
  {
    n: "09",
    at: 75,
    title: "What will you build",
    line: "Same framework. Your agent.",
  },
  {
    n: "10",
    at: 85,
    title: "Everything around it",
    line: "You build the agent. Intelligo is everything around it.",
  },
] as const;
