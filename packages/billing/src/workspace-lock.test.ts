/**
 * The pure half of the workspace lock: what counts as a lock timeout,
 * which transactions are run again, and what the timeout may be set to.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@intelligo-dev/core/db", () => ({ db: {} }));

import {
  isLockTimeout,
  setWorkspaceLockTimeout,
  withLockRetry,
} from "./workspace-lock";

const lockTimeout = () =>
  Object.assign(new Error("canceling statement due to lock timeout"), {
    code: "55P03",
  });

describe("isLockTimeout", () => {
  it("knows Postgres' lock_not_available, bare or wrapped by the driver", () => {
    expect(isLockTimeout(lockTimeout())).toBe(true);
    expect(
      isLockTimeout(
        Object.assign(new Error("Failed query"), { cause: lockTimeout() })
      )
    ).toBe(true);
  });

  it("is no other error", () => {
    expect(
      isLockTimeout(Object.assign(new Error("dup"), { code: "23505" }))
    ).toBe(false);
    expect(isLockTimeout(new Error("down"))).toBe(false);
    expect(isLockTimeout(null)).toBe(false);
  });
});

describe("withLockRetry", () => {
  it("runs again when the lock was not free in time", async () => {
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(lockTimeout())
      .mockRejectedValueOnce(lockTimeout())
      .mockResolvedValue("settled");

    expect(await withLockRetry(run)).toBe("settled");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("gives up after three tries, with the lock timeout as the error", async () => {
    const run = vi.fn<() => Promise<string>>().mockRejectedValue(lockTimeout());

    await expect(withLockRetry(run)).rejects.toMatchObject({ code: "55P03" });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not run again after any other failure", async () => {
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new Error("ledger unavailable"));

    await expect(withLockRetry(run)).rejects.toThrow("ledger unavailable");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("setWorkspaceLockTimeout", () => {
  it("takes a positive whole number of milliseconds, or null", () => {
    expect(() => setWorkspaceLockTimeout(0)).toThrow(/positive whole number/);
    expect(() => setWorkspaceLockTimeout(1.5)).toThrow(/positive whole number/);
    expect(() => setWorkspaceLockTimeout(Number.NaN)).toThrow();
    expect(() => setWorkspaceLockTimeout(3_000)).not.toThrow();
    expect(() => setWorkspaceLockTimeout(null)).not.toThrow();
  });
});
