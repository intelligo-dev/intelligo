/**
 * A turn whose runtime may switch models: which one admission holds
 * for, and which one the turn is settled as.
 */

import { beforeAll, describe, expect, it } from "vitest";

import {
  DEFAULT_MODELS,
  registerModels,
} from "@intelligo-dev/executions/pricing";

import { answeringModel, dearestModel } from "./answering-model";

const FLASH = "google/gemini-2.5-flash";
const PRO = "google/gemini-2.5-pro";
const MINI = "openai/gpt-5-mini";

beforeAll(() => {
  registerModels(DEFAULT_MODELS);
});

describe("dearestModel", () => {
  it("is the turn's own model when no other is named", () => {
    expect(dearestModel(FLASH, undefined, {})).toBe(FLASH);
    expect(dearestModel(FLASH, [], {})).toBe(FLASH);
  });

  it("is the named model whose worst case is the largest", () => {
    expect(dearestModel(FLASH, [PRO, MINI], { inputTokens: 1_000 })).toBe(PRO);
    expect(dearestModel(PRO, [FLASH, MINI], { inputTokens: 1_000 })).toBe(PRO);
  });

  it("keeps the turn's own model over a cheaper one", () => {
    expect(dearestModel(FLASH, [MINI], { inputTokens: 1_000 })).toBe(FLASH);
  });

  it("keeps the turn's own model over one that costs the same", () => {
    const flash = DEFAULT_MODELS.find((model) => model.id === FLASH)!;
    registerModels([{ ...flash, id: "test/flash-twin" }]);

    expect(
      dearestModel(FLASH, ["test/flash-twin"], { inputTokens: 1_000 })
    ).toBe(FLASH);
  });

  it("passes over a model with no registered price", () => {
    expect(dearestModel(FLASH, ["acme/unpriced", PRO], {})).toBe(PRO);
    expect(dearestModel(FLASH, ["acme/unpriced"], {})).toBe(FLASH);
  });

  it("leaves an unpriced turn model for admission to refuse", () => {
    expect(dearestModel("acme/unpriced", [PRO], {})).toBe("acme/unpriced");
  });
});

describe("answeringModel", () => {
  it("is the turn's own model when the runtime named none, or named it, with nothing ignored", () => {
    expect(answeringModel(FLASH, undefined, [PRO])).toStrictEqual({
      modelId: FLASH,
    });
    expect(answeringModel(FLASH, FLASH, [PRO])).toStrictEqual({
      modelId: FLASH,
    });
  });

  it("is a named model the agent declared", () => {
    expect(answeringModel(FLASH, PRO, [PRO, MINI])).toEqual({ modelId: PRO });
  });

  it("ignores a model the agent did not declare, since nothing was held for it", () => {
    expect(answeringModel(FLASH, PRO, [MINI])).toEqual({
      modelId: FLASH,
      ignored: PRO,
    });
    expect(answeringModel(FLASH, PRO, undefined)).toEqual({
      modelId: FLASH,
      ignored: PRO,
    });
  });

  it("ignores a declared model with no registered price", () => {
    expect(answeringModel(FLASH, "acme/unpriced", ["acme/unpriced"])).toEqual({
      modelId: FLASH,
      ignored: "acme/unpriced",
    });
  });

  it("ignores a value that is not a model id", () => {
    for (const named of [42, {}, "", null]) {
      expect(answeringModel(FLASH, named, [PRO]).modelId).toBe(FLASH);
    }
  });
});
