/**
 * The film's timeline: ten scenes back to back, and the line a muted
 * viewer reads in each. The README's script table, the site's chapters
 * (apps/website/src/lib/film.ts) and its captions (film.en.vtt) are this
 * file's reading copy; tests/architecture/docs.test.ts holds them to it,
 * which is why it imports nothing.
 */

/** The film's frame rate. */
export const FPS = 30;
/** Seconds → frames. */
export const s = (seconds: number) => Math.round(seconds * FPS);

export const SCENES = [
  { id: "hook", title: "A product, working", seconds: 16 },
  { id: "xray", title: "Who wrote what", seconds: 10 },
  { id: "command", title: "One command", seconds: 10 },
  { id: "approval", title: "Ask first", seconds: 7 },
  { id: "priced", title: "Every run priced", seconds: 8 },
  { id: "unpaid", title: "Never unpaid", seconds: 8 },
  { id: "margin", title: "Your margin", seconds: 8 },
  { id: "yours", title: "Yours to change", seconds: 8 },
  { id: "builds", title: "What will you build", seconds: 10 },
  { id: "end", title: "Everything around it", seconds: 7 },
] as const;

export type SceneId = (typeof SCENES)[number]["id"];

export const DURATION = SCENES.reduce(
  (sum, scene) => sum + s(scene.seconds),
  0,
);

/** Where each scene starts, in frames from the film's start. */
export const START: Record<SceneId, number> = (() => {
  const out = {} as Record<SceneId, number>;
  let at = 0;
  for (const scene of SCENES) {
    out[scene.id] = at;
    at += s(scene.seconds);
  }
  return out;
})();

export type Line = {
  scene: SceneId;
  /** Seconds into the scene. */
  from: number;
  to: number;
  kicker?: string;
  line: string;
};

export const LINES: Line[] = [
  { scene: "hook", from: 1, to: 5.2, line: "Pitch it an idea." },
  {
    scene: "hook",
    from: 5.4,
    to: 10.6,
    line: "It plans, researches and cites its sources.",
  },
  {
    scene: "hook",
    from: 10.8,
    to: 13.2,
    line: "Then it builds the landing page.",
  },
  {
    scene: "hook",
    from: 13.4,
    to: 16,
    line: "Every token of it metered and billed.",
  },
  {
    scene: "xray",
    from: 0.6,
    to: 5,
    line: "Its builder wrote one thing: the agent.",
  },
  {
    scene: "xray",
    from: 5.2,
    to: 10,
    line: "Everything around it came from Intelligo.",
  },
  {
    scene: "command",
    from: 0.5,
    to: 6.6,
    kicker: "One command",
    line: "Every page, as your own source.",
  },
  {
    scene: "command",
    from: 6.8,
    to: 10,
    kicker: "One command",
    line: "Running before you add a model key.",
  },
  {
    scene: "approval",
    from: 0.3,
    to: 7,
    kicker: "Ask first",
    line: "Tools that act wait for a human.",
  },
  {
    scene: "priced",
    from: 0.3,
    to: 4.2,
    kicker: "Every run priced",
    line: "Held at its worst case.",
  },
  {
    scene: "priced",
    from: 4.4,
    to: 8,
    kicker: "Every run priced",
    line: "Charged what it actually cost.",
  },
  {
    scene: "unpaid",
    from: 0.3,
    to: 4.6,
    kicker: "Never unpaid",
    line: "Out of credits? The model is never called.",
  },
  {
    scene: "unpaid",
    from: 4.8,
    to: 8,
    kicker: "Never unpaid",
    line: "The upgrade is.",
  },
  {
    scene: "margin",
    from: 0.3,
    to: 8,
    kicker: "Your margin",
    line: "What the model cost you. What they paid. Your margin.",
  },
  {
    scene: "yours",
    from: 0.3,
    to: 4.6,
    kicker: "Yours to change",
    line: "Make it yours in config you own.",
  },
  {
    scene: "yours",
    from: 4.8,
    to: 8,
    kicker: "Yours to change",
    line: "Upgrades never overwrite it.",
  },
  {
    scene: "builds",
    from: 0.5,
    to: 10,
    kicker: "What will you build?",
    line: "Same framework. Your agent.",
  },
];
