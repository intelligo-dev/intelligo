import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { cn } from "../lib";

export { FPS, s } from "./script";

const OUT = Easing.bezier(0.16, 1, 0.3, 1);
const IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);

/** `frame` mapped across [a, b] → [from, to], eased out, clamped. */
export function ease(
  frame: number,
  [a, b]: readonly [number, number],
  [from, to]: readonly [number, number] = [0, 1],
  curve: "out" | "inOut" | "linear" = "out",
): number {
  if (b <= a) return frame >= b ? to : from;
  return interpolate(frame, [a, b], [from, to], {
    easing: curve === "out" ? OUT : curve === "inOut" ? IN_OUT : undefined,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}

/** A spring that starts at `delay` frames. */
export function useSpring(delay = 0, damping = 200, durationInFrames?: number) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: frame - delay,
    fps,
    config: { damping },
    durationInFrames,
  });
}

/** `text` typed between frames a and b. */
export function typed(frame: number, a: number, b: number, text: string) {
  const p = ease(frame, [a, b], [0, 1], "linear");
  return text.slice(0, Math.round(p * text.length));
}

/** Whole words of `text` revealed between frames a and b, as a stream. */
export function streamed(frame: number, a: number, b: number, text: string) {
  const p = ease(frame, [a, b], [0, 1], "linear");
  if (p >= 1) return text;
  const cut = Math.round(p * text.length);
  const space = text.lastIndexOf(" ", cut);
  return text.slice(0, Math.max(0, space));
}

/** Fades a whole scene in and out at its edges. */
export function SceneFade({
  children,
  duration,
  fadeIn = 10,
  fadeOut = 10,
}: {
  children: ReactNode;
  duration: number;
  fadeIn?: number;
  fadeOut?: number;
}) {
  const frame = useCurrentFrame();
  const opacity = Math.min(
    ease(frame, [0, fadeIn]),
    ease(frame, [duration - fadeOut, duration], [1, 0], "linear"),
  );
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
}

/** The ground every scene stands on: the page colour, a soft light, a fine grid. */
export function Backdrop() {
  return (
    <AbsoluteFill className="bg-background">
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(to right, color-mix(in oklab, var(--foreground) 5%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in oklab, var(--foreground) 5%, transparent) 1px, transparent 1px)",
          backgroundSize: "64px 64px",
          maskImage:
            "radial-gradient(ellipse 70% 60% at 50% 40%, black 20%, transparent 75%)",
        }}
      />
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 60% 50% at 50% 30%, color-mix(in oklab, var(--foreground) 6%, transparent), transparent 70%)",
        }}
      />
    </AbsoluteFill>
  );
}

/**
 * A camera over a 1920×1080 world: `zoom` scales about the world point
 * (`x`, `y`), which lands at the frame's centre.
 */
export function Camera({
  x = 960,
  y = 540,
  zoom = 1,
  children,
}: {
  x?: number;
  y?: number;
  zoom?: number;
  children: ReactNode;
}) {
  return (
    <AbsoluteFill
      style={{
        transformOrigin: "0 0",
        transform: `translate(${960 - x * zoom}px, ${540 - y * zoom}px) scale(${zoom})`,
      }}
    >
      {children}
    </AbsoluteFill>
  );
}

/** Interpolates a camera across keyframes `[frame, {x, y, zoom}]`. */
export function cameraAt(
  frame: number,
  keys: [number, { x: number; y: number; zoom: number }][],
) {
  const first = keys[0]![1];
  if (frame <= keys[0]![0]) return first;
  for (let i = 1; i < keys.length; i++) {
    const [f1, b] = keys[i]!;
    const [f0, a] = keys[i - 1]!;
    if (frame <= f1) {
      const p = ease(frame, [f0, f1], [0, 1], "inOut");
      return {
        x: a.x + (b.x - a.x) * p,
        y: a.y + (b.y - a.y) * p,
        zoom: a.zoom + (b.zoom - a.zoom) * p,
      };
    }
  }
  return keys[keys.length - 1]![1];
}

/** A desktop window: traffic lights, an address, and the app inside. */
export function Window({
  width,
  height,
  address,
  children,
  className,
  style,
  dark = false,
}: {
  width: number;
  height: number;
  address?: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  dark?: boolean;
}) {
  return (
    <div
      className={cn(
        "absolute flex flex-col overflow-hidden rounded-[14px] border",
        dark
          ? "border-white/10 bg-[#0b0b0c] text-white"
          : "border-border bg-background",
        className,
      )}
      style={{
        width,
        height,
        boxShadow:
          "0 50px 100px -20px rgb(0 0 0 / 0.25), 0 30px 60px -30px rgb(0 0 0 / 0.3), 0 0 0 1px rgb(0 0 0 / 0.02)",
        ...style,
      }}
    >
      <div
        className={cn(
          "relative flex h-10 shrink-0 items-center gap-2 border-b px-4",
          dark ? "border-white/10 bg-[#141416]" : "border-border bg-muted/60",
        )}
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={cn(
              "size-3 rounded-full",
              dark ? "bg-white/15" : "bg-foreground/15",
            )}
          />
        ))}
        {address && (
          <span
            className={cn(
              "mono absolute left-1/2 -translate-x-1/2 rounded-md px-3 py-1 text-[13px]",
              dark ? "text-white/50" : "bg-background/70 text-muted-foreground",
            )}
          >
            {address}
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * The line a muted viewer reads: a small mono kicker over one short
 * sentence, at the bottom of the frame on a soft fade.
 */
export function Caption({
  kicker,
  line,
  from,
  to,
}: {
  kicker?: string;
  line: string;
  from: number;
  to: number;
}) {
  const frame = useCurrentFrame();
  const enter = ease(frame, [from, from + 14]);
  const leave = ease(frame, [to - 10, to], [0, 1], "linear");
  const opacity = enter * (1 - leave);
  if (opacity <= 0) return null;
  return (
    <div
      className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 pb-[64px]"
      style={{ opacity, transform: `translateY(${(1 - enter) * 16}px)` }}
    >
      {kicker && (
        <span className="mono text-[17px] font-medium tracking-[0.18em] text-muted-foreground uppercase">
          {kicker}
        </span>
      )}
      <span className="heading text-center text-[56px] leading-tight font-semibold tracking-tight text-foreground">
        {line}
      </span>
    </div>
  );
}

/** The fade under captions, so they read over a zoomed app. */
export function CaptionShade({ strength = 1 }: { strength?: number }) {
  return (
    <div
      className="absolute inset-x-0 bottom-0 h-[300px]"
      style={{
        opacity: strength,
        background:
          "linear-gradient(to top, var(--background) 30%, color-mix(in oklab, var(--background) 80%, transparent) 60%, transparent)",
      }}
    />
  );
}

/** A pointer that glides between points and presses on `clickAt`. */
export function Cursor({
  path,
  clickAt,
}: {
  path: [number, { x: number; y: number }][];
  clickAt?: number;
}) {
  const frame = useCurrentFrame();
  let at = path[0]![1];
  for (let i = 1; i < path.length; i++) {
    const [f0, a] = path[i - 1]!;
    const [f1, b] = path[i]!;
    if (frame >= f0) {
      const p = ease(frame, [f0, f1], [0, 1], "inOut");
      at = { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
    }
  }
  const visible = ease(frame, [path[0]![0] - 6, path[0]![0]]);
  const press =
    clickAt !== undefined
      ? 1 - 0.18 * Math.max(0, 1 - Math.abs(frame - clickAt) / 5)
      : 1;
  const ring = clickAt !== undefined ? ease(frame, [clickAt, clickAt + 14]) : 0;
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: at.x, top: at.y, opacity: visible }}
    >
      {clickAt !== undefined && frame >= clickAt && (
        <span
          className="absolute rounded-full border-2 border-foreground/40"
          style={{
            width: 44,
            height: 44,
            left: -22,
            top: -22,
            opacity: 1 - ring,
            transform: `scale(${0.4 + ring})`,
          }}
        />
      )}
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        style={{ transform: `scale(${press})`, transformOrigin: "4px 3px" }}
      >
        <path
          d="M4 3l14 7.5-6 1.6L9 18z"
          fill="var(--foreground)"
          stroke="var(--background)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

/** A small rounded label pinned to the stage — a fact about what is on screen. */
export function Chip({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={cn(
        "mono absolute flex items-center gap-2 rounded-full border border-border bg-background/95 px-4 py-2 text-[17px] text-foreground shadow-lg",
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
}
