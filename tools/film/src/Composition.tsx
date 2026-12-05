import { Composition } from "remotion";
import { Film } from "./Film";
import { FPS } from "./film/kit";
import { DURATION } from "./film/script";

/**
 * The film's length is the sum of its scenes (`film/script.ts`).
 *
 * One composition, both themes: `theme` is a render prop, not a second
 * `<Composition>` — `pnpm render`/`render:dark` pass it via `--props`.
 * `defaultProps` here only picks what Studio's own preview opens on.
 */
const DURATION_IN_FRAMES = DURATION;

export const FilmComposition = () => {
  return (
    <Composition
      id="Film"
      component={Film}
      durationInFrames={DURATION_IN_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ theme: "light" }}
    />
  );
};
