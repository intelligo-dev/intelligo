import { AbsoluteFill, Sequence, useCurrentFrame } from "remotion";
import { MotionConfig } from "motion/react";
import { loadFont as loadGeist } from "@remotion/google-fonts/Geist";
import { loadFont as loadGeistMono } from "@remotion/google-fonts/GeistMono";
import { loadFont as loadOutfit } from "@remotion/google-fonts/Outfit";
import { FilmProviders } from "./FilmProviders";
import {
  Backdrop,
  Caption,
  CaptionShade,
  SceneFade,
  ease,
  s,
} from "./film/kit";
import { LINES, SCENES, START, type SceneId } from "./film/script";
import {
  ApprovalScene,
  BuildsScene,
  CommandScene,
  EndScene,
  HookScene,
  MarginScene,
  PricedScene,
  UnpaidScene,
  XRayScene,
  YoursScene,
} from "./film/scenes";

loadGeist();
loadGeistMono();
loadOutfit();

/**
 * The project film. A product working first — the trial's real agent on
 * a real model, replayed from its stored parts — then who wrote what,
 * the one command, five proofs, three products and the close. The stage
 * is the registry's own components (src/ui, see scripts/sync-ui.mjs);
 * the timeline and every caption are `film/script.ts`.
 *
 * Motion runs reduced: every component settles to its end state at once
 * and the film's own frame-driven easing does the moving, so each frame
 * renders the same every time.
 */

const SCENE_COMPONENTS: Record<SceneId, () => React.JSX.Element> = {
  hook: HookScene,
  xray: XRayScene,
  command: CommandScene,
  approval: ApprovalScene,
  priced: PricedScene,
  unpaid: UnpaidScene,
  margin: MarginScene,
  yours: YoursScene,
  builds: BuildsScene,
  end: EndScene,
};

/** Scenes whose stage reaches the caption band and needs the shade under it. */
const SHADED: SceneId[] = ["hook", "approval", "priced", "unpaid", "margin"];

function Captions() {
  const frame = useCurrentFrame();
  const scene = SCENES.find(
    (sc) => frame >= START[sc.id] && frame < START[sc.id] + s(sc.seconds),
  );
  const shade =
    scene && SHADED.includes(scene.id)
      ? ease(frame, [START[scene.id], START[scene.id] + 10]) *
        (1 -
          ease(frame, [
            START[scene.id] + s(scene.seconds) - 8,
            START[scene.id] + s(scene.seconds),
          ]))
      : 0;
  return (
    <AbsoluteFill>
      <CaptionShade strength={shade} />
      {LINES.map((line, i) => (
        <Caption
          key={i}
          kicker={line.kicker}
          line={line.line}
          from={START[line.scene] + s(line.from)}
          to={START[line.scene] + s(line.to)}
        />
      ))}
    </AbsoluteFill>
  );
}

export function Film({ theme = "light" }: { theme?: "light" | "dark" }) {
  return (
    <AbsoluteFill className={theme === "dark" ? "dark" : undefined}>
      <MotionConfig reducedMotion="always">
        <FilmProviders>
          <AbsoluteFill className="bg-background font-sans text-foreground antialiased">
            <Backdrop />
            {SCENES.map((scene) => {
              const Scene = SCENE_COMPONENTS[scene.id];
              const duration = s(scene.seconds);
              return (
                <Sequence
                  key={scene.id}
                  from={START[scene.id]}
                  durationInFrames={duration}
                  name={scene.title}
                >
                  <SceneFade
                    duration={duration}
                    fadeIn={scene.id === "hook" ? 18 : 10}
                    fadeOut={scene.id === "end" ? 1 : 10}
                  >
                    <Scene />
                  </SceneFade>
                </Sequence>
              );
            })}
            <Captions />
          </AbsoluteFill>
        </FilmProviders>
      </MotionConfig>
    </AbsoluteFill>
  );
}
