import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createRegistry,
  createRegistryRef,
  describeComposition,
} from "./registry";

/** A key nothing else uses, so the global registry stays clean. */
const key = () => `test/${crypto.randomUUID()}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createRegistry", () => {
  it("returns the same map for the same key", () => {
    const k = key();
    const a = createRegistry<number>(k);
    a.set("x", 1);

    // A second caller — in production a second copy of the module — sees
    // the first one's writes.
    expect(createRegistry<number>(k).get("x")).toBe(1);
    expect(createRegistry<number>(k)).toBe(a);
  });

  it("keeps different keys apart", () => {
    const a = createRegistry<number>(key());
    const b = createRegistry<number>(key());
    a.set("x", 1);
    expect(b.has("x")).toBe(false);
  });

  it("stores behind a cross-realm symbol, not a module variable", () => {
    const k = key();
    createRegistry<number>(k).set("x", 1);

    const symbol = Symbol.for(`@intelligo-dev/registry/${k}`);
    const slot = (
      globalThis as unknown as Record<
        symbol,
        { map: Map<string, number> } | undefined
      >
    )[symbol];
    expect(slot?.map.get("x")).toBe(1);
  });

  it("adopts a slot another module instance created, and says so once", () => {
    const k = key();
    const symbol = Symbol.for(`@intelligo-dev/registry/${k}`);
    const planted = new Map<string, number>([["x", 42]]);
    (globalThis as unknown as Record<symbol, unknown>)[symbol] = {
      map: planted,
      origin: "file:///some/other/bundle/registry.js",
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(createRegistry<number>(k)).toBe(planted);
    expect(warn).toHaveBeenCalledTimes(1);

    // The warning has to be actionable on its own: which registry,
    // which two module instances, and that the map itself is fine —
    // otherwise it reads as an error and someone "fixes" the registry.
    const message = warn.mock.calls[0]![0] as string;
    expect(message).toContain(k);
    // Both ends of the duplication: the copy that is asking now, and
    // the copy that got there first.
    expect(message).toContain("core/src/registry.ts");
    expect(message).toContain("file:///some/other/bundle/registry.js");
    expect(message).toMatch(/second module/);
    expect(message).toMatch(/safe/);
    expect(message).toMatch(/duplicated/);

    // Once per key: the condition persists for the life of the
    // process, and a warning on every read would bury the log.
    createRegistry<number>(k);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("does not warn when the same instance asks twice", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const k = key();
    createRegistry<number>(k);
    createRegistry<number>(k);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("createRegistryRef", () => {
  it("shares one value across callers", () => {
    const k = key();
    const a = createRegistryRef<string | undefined>(k, undefined);
    const b = createRegistryRef<string | undefined>(k, undefined);

    a.set("alpha");
    expect(b.get()).toBe("alpha");
  });

  it("does not overwrite a value a previous caller set", () => {
    // The composition root can run before or after the module that
    // reads the ref is first imported; initialising on every call
    // would make the order matter.
    const k = key();
    createRegistryRef<string | undefined>(k, undefined).set("alpha");
    expect(createRegistryRef<string | undefined>(k, undefined).get()).toBe(
      "alpha"
    );
  });

  it("keeps an explicit undefined distinct from unset", () => {
    const k = key();
    const ref = createRegistryRef<string | undefined>(k, "initial");
    ref.set(undefined);
    expect(createRegistryRef<string | undefined>(k, "initial").get()).toBe(
      undefined
    );
  });

  it("reads back the initial value it was created with", () => {
    // Without this every reader before the composition root would see
    // undefined instead of the initial value.
    expect(createRegistryRef(key(), "initial").get()).toBe("initial");
  });

  it("keeps its box in its own namespace, under a stable slot name", () => {
    const k = key();
    createRegistryRef<string | undefined>(k, "initial");

    // A ref is a map of one entry; both halves of that are contract,
    // because the other copy of the module has to find the same box.
    expect(createRegistry<string>(`ref/${k}`).get("value")).toBe("initial");
    // And it does not squat on the plain key of the same name.
    expect(createRegistry<string>(k).size).toBe(0);
  });
});

describe("describeComposition", () => {
  const entry = (k: string) =>
    describeComposition().find((described) => described.key === k);

  it("lists a registry with how many entries it holds", () => {
    const k = key();
    const plans = createRegistry<object>(k);
    expect(entry(k)).toEqual({ key: k, kind: "map", bound: false, size: 0 });

    plans.set("free", {});
    plans.set("pro", {});
    expect(entry(k)).toEqual({ key: k, kind: "map", bound: true, size: 2 });
  });

  it("lists a single value as bound once it holds something", () => {
    const k = key();
    const ref = createRegistryRef<unknown>(k, null);
    expect(entry(k)).toEqual({ key: k, kind: "ref", bound: false, size: 0 });

    ref.set(() => "a secret-bearing function");
    expect(entry(k)).toEqual({ key: k, kind: "ref", bound: true, size: 1 });

    ref.set(undefined);
    expect(entry(k)).toMatchObject({ bound: false, size: 0 });
  });

  it("counts what a single value holds when it is a collection", () => {
    const k = key();
    const ref = createRegistryRef<unknown>(k, null);

    ref.set(new Map([["a", 1]]));
    expect(entry(k)).toMatchObject({ bound: true, size: 1 });
    ref.set(new Set([1, 2, 3]));
    expect(entry(k)).toMatchObject({ bound: true, size: 3 });
    ref.set(["x", "y"]);
    expect(entry(k)).toMatchObject({ bound: true, size: 2 });
    // An empty collection is a seam nobody filled.
    ref.set([]);
    expect(entry(k)).toMatchObject({ bound: false, size: 0 });
    ref.set(new Map());
    expect(entry(k)).toMatchObject({ bound: false, size: 0 });
  });

  it("names a single value by its own key, without the storage prefix", () => {
    const k = key();
    createRegistryRef<string>(k, "x");
    const keys = describeComposition().map((described) => described.key);
    expect(keys).toContain(k);
    expect(keys).not.toContain(`ref/${k}`);
  });

  it("carries no value: only keys, kinds and counts", () => {
    const k = key();
    createRegistry<string>(k).set("stripe", "sk_live_do_not_print");
    createRegistryRef<string>(`${k}-ref`, "postgres-password");

    const text = JSON.stringify(describeComposition());
    expect(text).not.toContain("sk_live_do_not_print");
    expect(text).not.toContain("postgres-password");
    expect(text).not.toContain("stripe");
  });

  it("is sorted by key, and leaves the rest of the global scope alone", () => {
    createRegistry<string>(key());
    const stray = Symbol.for(`test/not-a-registry/${crypto.randomUUID()}`);
    (globalThis as unknown as Record<symbol, unknown>)[stray] = { map: 1 };

    const keys = describeComposition().map((described) => described.key);

    expect(keys).toEqual([...keys].sort());
    expect(keys.some((k) => k.includes("not-a-registry"))).toBe(false);
    delete (globalThis as unknown as Record<symbol, unknown>)[stray];
  });
});
