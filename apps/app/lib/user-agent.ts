/**
 * A browser and a system, read from a user-agent string, for the list of
 * places an account is signed in. Good enough to tell a phone from a
 * laptop; a string it does not recognise yields nulls, and the list
 * says "Unknown device".
 */

export interface Device {
  browser: string | null;
  system: string | null;
}

/** First match wins: Edge and Opera name Chrome too, Chrome names Safari. */
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

/** First match wins: an iPhone names Mac OS X, Android names Linux. */
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

const first = (table: [RegExp, string][], text: string) =>
  table.find(([pattern]) => pattern.test(text))?.[1] ?? null;

export function describeUserAgent(userAgent: string | null): Device {
  if (!userAgent) return { browser: null, system: null };
  return {
    browser: first(BROWSERS, userAgent),
    system: first(SYSTEMS, userAgent),
  };
}
