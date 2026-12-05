/**
 * The runners on work priced by what it turns out to be: the price is
 * held when the run begins, the result is measured when it ends, and a
 * failure measures nothing.
 */

import { describe, expect, it, vi } from "vitest";

import { money } from "@intelligo-dev/core/money";

import { SettlementPendingError } from "./errors";
import type { Executions } from "./lifecycle";
import {
  runWithExecution,
  streamWithExecution,
  type NativeResult,
} from "./runner";

function fakeExecutions() {
  const complete = vi.fn().mockResolvedValue(undefined);
  const fail = vi.fn().mockResolvedValue(undefined);
  const begin = vi.fn().mockResolvedValue({
    id: "e-1",
    requestId: "req-1",
    allowed: true,
    usingTrialCredits: false,
    complete,
    fail,
  });
  return {
    executions: { begin } as unknown as Executions,
    begin,
    complete,
    fail,
  };
}

const usd = (amount: number) => money(amount, "USD");

/** A transcription priced by the minute, of at most ten minutes. */
const transcription = {
  workspaceId: "ws-1",
  userId: "u-1",
  capability: "audio.transcribe",
  price: usd(10_000_000),
  providerCost: usd(60_000),
  measure: (result: NativeResult) => ({
    charge: usd(Math.round(Number(result.minutes) * 1_000_000)),
    providerCost: usd(Math.round(Number(result.minutes) * 6_000)),
  }),
};

describe("work charged by what it measured", () => {
  it("holds the price, and settles what the result measured", async () => {
    const { executions, begin, complete } = fakeExecutions();

    await runWithExecution({ ...transcription, executions }, async () => ({
      minutes: 3.4,
    }));

    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({
        price: usd(10_000_000),
        providerCost: usd(60_000),
      })
    );
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({
        charge: usd(3_400_000),
        providerCost: usd(20_400),
      })
    );
  });

  it("charges the whole price when nothing measures the result", async () => {
    const { executions, begin, complete } = fakeExecutions();
    const { measure: _unmeasured, ...fixed } = transcription;

    await runWithExecution({ ...fixed, executions }, async () => ({}));

    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({ price: usd(10_000_000) })
    );
    expect(complete.mock.calls[0]![0]).not.toHaveProperty("charge");
  });

  it("begins a run priced by its model with no price", async () => {
    const { executions, begin } = fakeExecutions();

    await runWithExecution(
      { workspaceId: "ws-1", capability: "support.reply", executions },
      async () => ({})
    );

    expect(begin.mock.calls[0]![0]).not.toHaveProperty("price");
    expect(begin.mock.calls[0]![0]).not.toHaveProperty("providerCost");
  });

  it("measures a stream when it settles, from the result it settled with", async () => {
    const { executions, complete } = fakeExecutions();

    const { settle } = await streamWithExecution(
      { ...transcription, executions },
      async () => ({ minutes: 0 })
    );
    await settle({ minutes: 2 });

    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ charge: usd(2_000_000) })
    );
  });

  it("releases the hold when the work fails, measuring nothing", async () => {
    const { executions, complete, fail } = fakeExecutions();
    const measure = vi.fn();

    await expect(
      runWithExecution({ ...transcription, measure, executions }, async () => {
        throw new Error("no audio");
      })
    ).rejects.toThrow("no audio");

    expect(fail).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("work that finished and could not be charged yet", () => {
  it("is returned, so the caller does not do paid work again", async () => {
    const { executions, complete } = fakeExecutions();
    complete.mockRejectedValue(
      new SettlementPendingError(new Error("db down"))
    );

    const result = await runWithExecution(
      { ...transcription, executions },
      async () => ({ minutes: 3 })
    );

    expect(result).toEqual({ minutes: 3 });
  });

  it("still fails when the run could not be completed for another reason", async () => {
    const { executions, complete } = fakeExecutions();
    complete.mockRejectedValue(new Error("measured more than was held"));

    await expect(
      runWithExecution({ ...transcription, executions }, async () => ({
        minutes: 3,
      }))
    ).rejects.toThrow("measured more than was held");
  });
});

describe("a run that takes long", () => {
  it("says it is alive every few minutes until it ends", async () => {
    vi.useFakeTimers();
    try {
      const { executions, begin, complete, fail } = fakeExecutions();
      const progress = vi.fn().mockResolvedValue(undefined);
      begin.mockResolvedValue({
        id: "e-1",
        requestId: "req-1",
        allowed: true,
        usingTrialCredits: false,
        complete,
        fail,
        progress,
      });
      let finish!: (value: NativeResult) => void;
      const work = new Promise<NativeResult>((resolve) => (finish = resolve));

      const running = runWithExecution(
        { ...transcription, executions },
        () => work
      );
      await vi.advanceTimersByTimeAsync(7 * 60_000);
      expect(progress).toHaveBeenCalledTimes(2);

      finish({ minutes: 1 });
      await running;
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(progress).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
