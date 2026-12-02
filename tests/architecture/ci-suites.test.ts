/**
 * Every suite that can skip itself runs somewhere in CI.
 *
 * An integration suite gates on a database URL and skips without one,
 * and the unit run empties it, so a suite runs only where a CI step
 * names it, by file or by a directory that holds it. One that no step
 * names is skipped on every run and stays green whatever it would say.
 *
 * Naming is half of it: a step that names a suite without setting the
 * variable the suite gates on runs it skipped. So each suite's gate is
 * read from its source, and the step that names it must set it.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { APPS_DIR, PACKAGES_DIR, ROOT, walk } from "./tree";

const INTEGRATION = /\.(int|integration)\.test\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;

const relative = (file: string) =>
  path.relative(ROOT, file).split(path.sep).join("/");

const suites = [PACKAGES_DIR, APPS_DIR]
  .flatMap((dir) => walk(dir, (name) => INTEGRATION.test(name)))
  .map(relative)
  .sort();

/**
 * The environment variables a suite skips without: `process.env.X`
 * read into a name, or directly, where the name decides between
 * `describe` and `describe.skip` or is the argument of `skipIf`.
 */
export function gateVariables(source: string): string[] {
  const named = new Map<string, string>();
  for (const [, name, variable] of source.matchAll(
    /\bconst\s+(\w+)\s*=\s*process\.env\.([A-Z0-9_]+)\s*;/g
  )) {
    named.set(name!, variable!);
  }
  const gates = new Set<string>();
  const conditions = [
    ...source.matchAll(/([^\n;=]+)\?\s*describe\s*:\s*describe\.skip/g),
    ...source.matchAll(/\.skipIf\(([^)]*)\)/g),
  ].map((match) => match[1]!);
  for (const condition of conditions) {
    for (const [, variable] of condition.matchAll(
      /process\.env\.([A-Z0-9_]+)/g
    )) {
      gates.add(variable!);
    }
    for (const [name] of condition.matchAll(/\b[A-Za-z_]\w*\b/g)) {
      const variable = named.get(name);
      if (variable) gates.add(variable);
    }
  }
  return [...gates].sort();
}

interface Step {
  job: string;
  /** Variables the step sets, with its job's and the workflow's. */
  env: Set<string>;
  /** The paths it passes to `vitest run`, as files or directories. */
  paths: string[];
}

/** The workflow's steps, read by indentation: jobs at 2, steps at 6. */
function steps(workflow: string): Step[] {
  const out: Step[] = [];
  const top = new Set<string>();
  let job = "";
  let jobEnv = new Set<string>();
  let step: { env: Set<string>; text: string[] } | null = null;
  let block: { indent: number; into: Set<string> } | null = null;

  const close = () => {
    if (!step) return;
    const paths: string[] = [];
    for (const [, command] of step.text
      .join("\n")
      .matchAll(/vitest run((?:[^\n]*\\\n)*[^\n]*)/g)) {
      for (const token of command!.split(/[\s\\]+/)) {
        if (/^(packages|apps|tools|tests)\//.test(token))
          paths.push(token.replace(/\/$/, ""));
      }
    }
    out.push({ job, env: new Set([...top, ...jobEnv, ...step.env]), paths });
    step = null;
  };

  for (const line of workflow.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    const text = line.trim();

    if (block && indent > block.indent) {
      const key = /^([A-Za-z_][A-Za-z0-9_]*):/.exec(text)?.[1];
      if (key) block.into.add(key);
      if (step) step.text.push(line);
      continue;
    }
    block = null;

    if (indent === 0 && text === "env:") {
      block = { indent, into: top };
    } else if (indent === 2 && /^[A-Za-z0-9_-]+:$/.test(text)) {
      close();
      job = text.slice(0, -1);
      jobEnv = new Set();
    } else if (indent === 4 && text === "env:") {
      block = { indent, into: jobEnv };
    } else if (indent === 6 && text.startsWith("- ")) {
      close();
      step = { env: new Set(), text: [line] };
    } else if (step) {
      step.text.push(line);
      if (indent === 8 && text === "env:") {
        block = { indent, into: step.env };
      }
    }
  }
  close();
  return out;
}

const names = (step: Step, file: string) =>
  step.paths.some((p) => file === p || file.startsWith(`${p}/`));

describe("gateVariables", () => {
  it("reads a gate from a named variable and from the call itself", () => {
    expect(
      gateVariables(`
        const PG_URL = process.env.TEST_PG_URL;
        const OTHER = process.env.NOT_A_GATE;
        const d = PG_URL ? describe : describe.skip;
      `)
    ).toEqual(["TEST_PG_URL"]);
    expect(
      gateVariables(`
        const ENDPOINT = process.env.TEST_S3_ENDPOINT;
        describe.skipIf(!ENDPOINT)("a bucket", () => {});
        describe.skipIf(!process.env.TEST_OTHER)("another", () => {});
      `)
    ).toEqual(["TEST_OTHER", "TEST_S3_ENDPOINT"]);
  });

  it("reads none from a suite that skips on something else", () => {
    expect(
      gateVariables(
        `describe.skipIf(process.platform === "win32")("posix only", () => {});`
      )
    ).toEqual([]);
  });
});

describe("suites that can skip, in CI", () => {
  const workflow = steps(
    readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")
  );
  const named = workflow.flatMap((step) => step.paths);

  const gated = [PACKAGES_DIR, APPS_DIR]
    .flatMap((dir) => walk(dir, (name) => TEST_FILE.test(name)))
    .map((file) => ({
      file: relative(file),
      gates: gateVariables(readFileSync(file, "utf8")),
    }))
    .filter((suite) => suite.gates.length > 0);

  it("finds the suites and the steps", () => {
    expect(suites.length).toBeGreaterThan(10);
    expect(named.length).toBeGreaterThan(5);
    expect(gated.length).toBeGreaterThan(30);
    expect(workflow.some((step) => step.env.has("TEST_PG_URL"))).toBe(true);
  });

  it("every integration suite is named by a CI step", () => {
    const unnamed = suites.filter(
      (file) => !workflow.some((step) => names(step, file))
    );
    expect(
      unnamed,
      `integration suites no CI step runs; add each to the step whose database it needs:\n  ${unnamed.join("\n  ")}`
    ).toEqual([]);
  });

  it("every suite file a step names exists", () => {
    const missing = named.filter(
      (p) => INTEGRATION.test(p) && !suites.includes(p)
    );
    expect(missing).toEqual([]);
  });

  it("every suite that skips without a variable is run by a step that sets it", () => {
    const skipped = gated
      .filter(
        ({ file, gates }) =>
          !workflow.some(
            (step) =>
              names(step, file) && gates.every((gate) => step.env.has(gate))
          )
      )
      .map(({ file, gates }) => `${file} (needs ${gates.join(", ")})`);
    expect(
      skipped,
      `suites that are skipped on every CI run; name each in a step that sets what it gates on:\n  ${skipped.join("\n  ")}`
    ).toEqual([]);
  });
});
