/**
 * Execution lifecycle tests: entitlement gates admission, terminal
 * transitions happen exactly once, settlement failures leave the row
 * unsettled rather than claiming success, and every transition emits
 * an audit event.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  insertValues: vi.fn(),
  insert: vi.fn(),
  updateReturning: vi.fn(),
  updateWhere: vi.fn(),
  updateSet: vi.fn(),
  update: vi.fn(),
  recordAuditEvent: vi.fn(),
  /** Rows `reconcile()` reads back. */
  selectRows: vi.fn(),
}));

vi.mock("@intelligo-dev/core/db", () => ({
  db: {
    insert: mocks.insert,
    update: mocks.update,
    select: () => ({
      from: () => ({
        where: () => ({ limit: mocks.selectRows }),
      }),
    }),
  },
}));

vi.mock("@intelligo-dev/core/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("@intelligo-dev/audit", () => ({
  recordAuditEvent: mocks.recordAuditEvent,
}));

vi.mock("./db/schema", () => ({
  executions: {
    id: "id",
    status: "status",
    currency: "currency",
    reservedMicros: "reserved_micros",
  },
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...args: unknown[]) => ({ op: "and", args })),
  or: vi.fn((...args: unknown[]) => ({ op: "or", args })),
  eq: vi.fn((col: unknown, val: unknown) => ({ op: "eq", col, val })),
  isNull: vi.fn((col: unknown) => ({ op: "isNull", col })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
    op: "sql",
    text: strings.join("?"),
    values,
  })),
}));

import { money } from "@intelligo-dev/core/money";

import { SettlementPendingError } from "./errors";
import { createExecutions } from "./lifecycle";
import { DEFAULT_MODELS, registerModel } from "./pricing";

/** The row inserted by begin(). */
function insertedRow() {
  return mocks.insertValues.mock.calls[0]![0]! as Record<string, unknown>;
}

/** The set() payload of the Nth update. */
function updatedFields(n = 0) {
  return mocks.updateSet.mock.calls[n]![0]! as Record<string, unknown>;
}

function auditActions() {
  return mocks.recordAuditEvent.mock.calls.map(
    (c) => (c[0] as { action: string }).action
  );
}

const beginInput = {
  workspaceId: "ws-1",
  userId: "u-1",
  capability: "support.reply",
  model: "google/gemini-2.5-flash",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.selectRows.mockResolvedValue([]);
  mocks.insert.mockReturnValue({ values: mocks.insertValues });
  mocks.insertValues.mockResolvedValue(undefined);
  mocks.update.mockReturnValue({ set: mocks.updateSet });
  mocks.updateSet.mockReturnValue({ where: mocks.updateWhere });
  mocks.updateWhere.mockReturnValue({ returning: mocks.updateReturning });
  // Default: every CAS wins. Tests that model a lost race override this.
  mocks.updateReturning.mockResolvedValue([{ id: "e-1" }]);
  mocks.recordAuditEvent.mockResolvedValue(undefined);
});

describe("begin", () => {
  it("records a running execution and allows the run when no ports are bound", async () => {
    const executions = createExecutions();

    const run = await executions.begin(beginInput);

    expect(run.allowed).toBe(true);
    expect(run.requestId).toBeTruthy();
    expect(insertedRow()).toMatchObject({
      workspaceId: "ws-1",
      userId: "u-1",
      capability: "support.reply",
      status: "running",
    });
  });

  it("reuses a supplied requestId as the correlation key", async () => {
    const executions = createExecutions();

    const run = await executions.begin({ ...beginInput, requestId: "req-42" });

    expect(run.requestId).toBe("req-42");
    expect(insertedRow().requestId).toBe("req-42");
  });

  it("gives the hold back when the execution row cannot be written", async () => {
    const releaseHold = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
      releaseHold,
    });
    mocks.insertValues.mockRejectedValueOnce(new Error("duplicate request_id"));

    await expect(
      executions.begin({ ...beginInput, requestId: "req-dup" })
    ).rejects.toThrow("duplicate request_id");
    expect(releaseHold).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      requestId: "req-dup",
    });
  });

  it("passes the capability and model to the entitlement port", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({ allowed: true });
    const executions = createExecutions({ checkEntitlement });

    await executions.begin({ ...beginInput, requestId: "req-1" });

    expect(checkEntitlement).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "u-1",
      capability: "support.reply",
      requestId: "req-1",
      model: "google/gemini-2.5-flash",
    });
  });

  it("carries a fixed-price run's provider cost to admission, the row and settlement", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({ allowed: true });
    const settleUsage = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({ checkEntitlement, settleUsage });
    const price = money(12_000, "USD");
    const providerCost = money(12_000, "USD");

    const run = await executions.begin({
      workspaceId: "ws-1",
      capability: "product.search",
      requestId: "req-fee",
      price,
      providerCost,
    });
    await run.complete();

    expect(checkEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ price, providerCost })
    );
    expect(insertedRow()).toMatchObject({ providerCostMicros: 12_000 });
    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({ price, providerCost })
    );
  });

  describe("a run charged what it measured", () => {
    const begun = async (
      extra: Partial<
        Parameters<ReturnType<typeof createExecutions>["begin"]>[0]
      > = {}
    ) => {
      const settleUsage = vi.fn().mockResolvedValue(undefined);
      const executions = createExecutions({
        checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
        settleUsage,
      });
      const run = await executions.begin({
        workspaceId: "ws-1",
        capability: "audio.transcribe",
        requestId: "req-measured",
        price: money(10_000_000, "USD"),
        ...extra,
      });
      return { run, settleUsage };
    };
    /** The fields the claim (`running` → `settling`) wrote. */
    const claim = () =>
      mocks.updateSet.mock.calls
        .map(([fields]) => fields as Record<string, unknown>)
        .find((fields) => fields.status === "settling");

    it("holds the price and settles the measured charge", async () => {
      const { run, settleUsage } = await begun();

      await run.complete({ charge: money(3_400_000, "USD") });

      // The hold was the whole price; the charge is what was measured.
      expect(insertedRow()).toMatchObject({ priceMicros: 10_000_000 });
      expect(settleUsage).toHaveBeenCalledWith(
        expect.objectContaining({ price: money(3_400_000, "USD") })
      );
      // On the row with the claim, so a settlement that dies is re-run
      // at the measured amount, not the held one.
      expect(claim()).toMatchObject({ priceMicros: 3_400_000 });
    });

    it("charges the price it began with when nothing was measured", async () => {
      const { run, settleUsage } = await begun();

      await run.complete();

      expect(settleUsage).toHaveBeenCalledWith(
        expect.objectContaining({ price: money(10_000_000, "USD") })
      );
      expect(claim()).not.toHaveProperty("priceMicros");
    });

    it("records the provider cost it measured, within the one it began with", async () => {
      const { run, settleUsage } = await begun({
        providerCost: money(60_000, "USD"),
      });

      await run.complete({
        charge: money(3_400_000, "USD"),
        providerCost: money(20_400, "USD"),
      });

      expect(settleUsage).toHaveBeenCalledWith(
        expect.objectContaining({ providerCost: money(20_400, "USD") })
      );
      expect(claim()).toMatchObject({ providerCostMicros: 20_400 });
    });

    it.each([
      [
        "more than was held",
        money(10_000_001, "USD"),
        /more than the 10000000 held/,
      ],
      [
        "in another currency",
        money(3_400_000, "MNT"),
        /USD, the currency of the price/,
      ],
      // Built by hand: `money()` itself refuses a fraction.
      [
        "a fraction of a micro",
        { amount: 3.4, currency: "USD" } as ReturnType<typeof money>,
        /whole number of micros/,
      ],
      ["less than nothing", money(-1, "USD"), /whole number of micros/],
      // A settlement port has no charge of nothing to record: that work
      // is failed, which releases the hold.
      ["nothing", money(0, "USD"), /ends with fail\(\)/],
    ])(
      "refuses a charge that is %s, and leaves the run open",
      async (_, charge, message) => {
        const { run, settleUsage } = await begun();

        await expect(run.complete({ charge })).rejects.toThrow(message);

        // Nothing was claimed or charged: the caller can still complete
        // with a charge that stands, or fail the run.
        expect(claim()).toBeUndefined();
        expect(settleUsage).not.toHaveBeenCalled();
      }
    );

    it("refuses a measured charge on a run that began without a price", async () => {
      const { run, settleUsage } = await begun({ price: undefined });

      await expect(
        run.complete({ charge: money(1_000, "USD") })
      ).rejects.toThrow(/began without a price/);
      expect(settleUsage).not.toHaveBeenCalled();
    });

    it("refuses a measured provider cost above the one that was held", async () => {
      const { run } = await begun({ providerCost: money(60_000, "USD") });

      await expect(
        run.complete({ providerCost: money(60_001, "USD") })
      ).rejects.toThrow(/more than the 60000 held/);
    });

    it("refuses a measured provider cost on a run that named none", async () => {
      const { run } = await begun();

      await expect(
        run.complete({ providerCost: money(1, "USD") })
      ).rejects.toThrow(/began without a provider cost/);
    });
  });

  it("carries who pays to admission, the row, each extension and settlement", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({ allowed: true });
    const extendHold = vi.fn().mockResolvedValue({ allowed: true });
    const settleUsage = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({
      checkEntitlement,
      extendHold,
      settleUsage,
    });

    const run = await executions.begin({
      ...beginInput,
      billTo: "platform",
      stepwise: true,
    });
    await run.extend!({ workload: { inputTokens: 10 } });
    await run.complete();

    const platform = expect.objectContaining({ billTo: "platform" });
    expect(checkEntitlement).toHaveBeenCalledWith(platform);
    expect(insertedRow()).toMatchObject({ billTo: "platform" });
    expect(extendHold).toHaveBeenCalledWith(platform);
    expect(settleUsage).toHaveBeenCalledWith(platform);
  });

  it("leaves the payer off the row when the workspace pays", async () => {
    const executions = createExecutions();

    await executions.begin(beginInput);
    await executions.begin({ ...beginInput, billTo: "workspace" });

    expect(mocks.insertValues.mock.calls[0]![0]).toMatchObject({
      billTo: null,
    });
    expect(mocks.insertValues.mock.calls[1]![0]).toMatchObject({
      billTo: null,
    });
  });

  it("refuses a payer it does not know, before anything is held or written", async () => {
    const checkEntitlement = vi.fn();
    const executions = createExecutions({ checkEntitlement });

    await expect(
      executions.begin({ ...beginInput, billTo: "nobody" as never })
    ).rejects.toThrow(/billTo/);
    expect(checkEntitlement).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("refuses a provider cost without a fixed price", async () => {
    const executions = createExecutions();
    await expect(
      executions.begin({ ...beginInput, providerCost: money(1, "USD") })
    ).rejects.toThrow("providerCost");
  });

  it("refuses a provider cost that is not US dollars, before anything is held or written", async () => {
    const checkEntitlement = vi.fn();
    const executions = createExecutions({ checkEntitlement });
    // The price is in the deployment's currency; the provider's bill is not.
    await expect(
      executions.begin({
        ...beginInput,
        price: money(50_000_000, "MNT"),
        providerCost: money(18_000_000, "MNT"),
      })
    ).rejects.toThrow(/providerCost is in USD/);
    expect(checkEntitlement).not.toHaveBeenCalled();
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "refuses a provider cost of %s micros",
    async (amount) => {
      const executions = createExecutions();
      await expect(
        executions.begin({
          ...beginInput,
          price: money(10_000, "USD"),
          providerCost: { amount, currency: "USD" } as never,
        })
      ).rejects.toThrow(/whole number of micros, zero or more/);
    }
  );

  it("accepts a provider cost of nothing: a fixed price the provider does not bill for", async () => {
    const executions = createExecutions();
    const run = await executions.begin({
      ...beginInput,
      price: money(10_000, "USD"),
      providerCost: money(0, "USD"),
    });
    expect(run.allowed).toBe(true);
  });

  it("refuses the run and records it when entitlement says no", async () => {
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({
        allowed: false,
        code: "allowance_depleted",
        reason: "Out of credits",
      }),
      settleUsage: vi.fn(),
    });

    const run = await executions.begin(beginInput);

    expect(run.allowed).toBe(false);
    expect(run.code).toBe("allowance_depleted");
    expect(run.reason).toBe("Out of credits");
    expect(insertedRow()).toMatchObject({
      status: "refused",
      refusalReason: "Out of credits",
      durationMs: 0,
    });
    expect(auditActions()).toEqual(["execution.refused"]);
  });

  it("makes complete() and fail() no-ops on a refused run", async () => {
    const settleUsage = vi.fn();
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: false }),
      settleUsage,
    });

    const run = await executions.begin(beginInput);
    await run.complete({ usage: { totalTokens: 100 } });
    await run.fail({ error: new Error("boom") });

    expect(settleUsage).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("carries the entitlement hold onto the row", async () => {
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({
        allowed: true,
        estimated: money(1500, "MNT"),
        usingTrialCredits: true,
      }),
    });

    const run = await executions.begin(beginInput);

    expect(run.estimated?.amount).toBe(1500);
    expect(run.usingTrialCredits).toBe(true);
    expect(insertedRow().reservedMicros).toBe(1500);
  });

  it("carries a typed hold onto the row, with the currency it is in", async () => {
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({
        allowed: true,
        estimated: money(4_820, "USD"),
      }),
    });

    const run = await executions.begin(beginInput);

    expect(run.estimated).toEqual(money(4_820, "USD"));
    expect(insertedRow()).toMatchObject({
      reservedMicros: 4_820,
      currency: "USD",
    });
  });
});

describe("complete", () => {
  it("settles usage, marks the row succeeded, and audits", async () => {
    const settleUsage = vi
      .fn()
      .mockResolvedValue({ charged: money(320, "MNT") });
    const executions = createExecutions({ settleUsage });
    // The run reports another model than it was admitted with, and
    // that model has a price: it is the one charged.
    registerModel({
      ...DEFAULT_MODELS[0]!,
      id: "anthropic/claude-sonnet-4-6",
    });

    const run = await executions.begin({ ...beginInput, requestId: "req-7" });
    await run.complete({
      usage: { inputTokens: 100, outputTokens: 250 },
      model: "anthropic/claude-sonnet-4-6",
    });

    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        requestId: "req-7",
        capability: "support.reply",
        model: "anthropic/claude-sonnet-4-6",
        inputTokens: 100,
        outputTokens: 250,
        totalTokens: 350,
      })
    );
    // Update 0 is the claim (running → settling); update 1 finalizes.
    expect(updatedFields(1)).toMatchObject({
      status: "succeeded",
      totalTokens: 350,
      chargedMicros: 320,
      model: "anthropic/claude-sonnet-4-6",
    });
    expect(auditActions()).toEqual(["execution.completed"]);
  });

  it("records a typed charge in micros, with the currency it is in", async () => {
    // What a USD deployment charges for one turn: a fraction of a cent,
    // which whole units could only round to nothing or to $1.
    const settleUsage = vi
      .fn()
      .mockResolvedValue({ charged: money(4_792, "USD") });
    const executions = createExecutions({ settleUsage });

    const run = await executions.begin(beginInput);
    await run.complete({ usage: { inputTokens: 1_100, outputTokens: 347 } });

    expect(updatedFields(1)).toMatchObject({
      status: "succeeded",
      chargedMicros: 4_792,
      currency: "USD",
    });
  });

  it("derives totalTokens from the split when the provider omits it", async () => {
    const settleUsage = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({ settleUsage });

    const run = await executions.begin(beginInput);
    await run.complete({ usage: { inputTokens: 7, outputTokens: 11 } });

    expect(settleUsage.mock.calls[0]![0]!.totalTokens).toBe(18);
  });

  it("leaves the execution unsettled and rethrows when settlement fails", async () => {
    const executions = createExecutions({
      settleUsage: vi.fn().mockRejectedValue(new Error("db down")),
    });

    const run = await executions.begin(beginInput);

    await expect(run.complete({ usage: { totalTokens: 10 } })).rejects.toThrow(
      "db down"
    );
    // The row is left in `settling` — non-terminal, so the stale sweep
    // reports it — and is never marked succeeded for unrecorded usage.
    const statuses = mocks.updateSet.mock.calls.map(
      (c) => (c[0] as { status?: string }).status
    );
    expect(statuses).toEqual(["settling"]);
    expect(auditActions()).toEqual(["execution.settlement_failed"]);
  });

  it("is idempotent: a second complete() does not re-audit", async () => {
    const executions = createExecutions();
    const run = await executions.begin(beginInput);

    await run.complete();
    mocks.updateReturning.mockResolvedValue([]); // row no longer `running`
    await run.complete();

    expect(auditActions()).toEqual(["execution.completed"]);
  });

  it("does not charge twice when complete() is called twice", async () => {
    // The money, not just the audit trail: settlement runs only after
    // the compare-and-swap, so a second call must not deduct again.
    const settleUsage = vi
      .fn()
      .mockResolvedValue({ charged: money(100, "MNT") });
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin(beginInput);

    await run.complete({ usage: { totalTokens: 10 } });
    mocks.updateReturning.mockResolvedValue([]); // lost the claim
    await run.complete({ usage: { totalTokens: 10 } });

    expect(settleUsage).toHaveBeenCalledTimes(1);
  });

  it("does not charge when fail() already claimed the execution", async () => {
    const settleUsage = vi
      .fn()
      .mockResolvedValue({ charged: money(100, "MNT") });
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin(beginInput);

    // A client abort wins the race: the row leaves `running` first.
    await run.fail({ error: new Error("client disconnected") });
    mocks.updateReturning.mockResolvedValue([]);
    await run.complete({ usage: { totalTokens: 10 } });

    expect(settleUsage).not.toHaveBeenCalled();
  });

  it("claims the row before spending money", async () => {
    const order: string[] = [];
    mocks.updateSet.mockImplementation((fields: Record<string, unknown>) => {
      order.push(`status:${fields.status}`);
      return { where: mocks.updateWhere };
    });
    const settleUsage = vi.fn().mockImplementation(async () => {
      order.push("settle");
      return { charged: money(1, "MNT") };
    });
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin(beginInput);

    await run.complete({ usage: { totalTokens: 10 } });

    expect(order).toEqual(["status:settling", "settle", "status:succeeded"]);
  });
});

describe("fail", () => {
  it("marks the row failed, releases the hold, and audits", async () => {
    const releaseHold = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({ releaseHold });

    const run = await executions.begin({ ...beginInput, requestId: "req-9" });
    await run.fail({ error: new Error("model timeout") });

    expect(updatedFields()).toMatchObject({
      status: "failed",
      errorMessage: "model timeout",
    });
    expect(releaseHold).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      requestId: "req-9",
    });
    expect(auditActions()).toEqual(["execution.failed"]);
  });

  it("survives a hold-release failure — the hold expires on its own", async () => {
    const executions = createExecutions({
      releaseHold: vi.fn().mockRejectedValue(new Error("release failed")),
    });

    const run = await executions.begin(beginInput);

    await expect(
      run.fail({ error: new Error("boom") })
    ).resolves.toBeUndefined();
    expect(auditActions()).toEqual(["execution.failed"]);
  });

  it("does not overwrite a completed execution", async () => {
    const executions = createExecutions();
    const run = await executions.begin(beginInput);

    await run.complete();
    mocks.updateReturning.mockResolvedValue([]); // already terminal
    await run.fail({ error: new Error("late abort") });

    expect(auditActions()).toEqual(["execution.completed"]);
  });

  it("does not release a hold that settlement already claimed", async () => {
    const releaseHold = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({
      settleUsage: vi.fn().mockResolvedValue({ charged: money(50, "MNT") }),
      releaseHold,
    });
    const run = await executions.begin(beginInput);

    await run.complete({ usage: { totalTokens: 10 } });
    mocks.updateReturning.mockResolvedValue([]); // no longer `running`
    await run.fail({ error: new Error("late abort") });

    expect(releaseHold).not.toHaveBeenCalled();
  });

  it("truncates very long error messages", async () => {
    const executions = createExecutions();
    const run = await executions.begin(beginInput);

    await run.fail({ error: new Error("x".repeat(5000)) });

    expect((updatedFields().errorMessage as string).length).toBe(1000);
  });
});

describe("progress", () => {
  it("writes the usage so far onto the running row, and charges nothing", async () => {
    const settleUsage = vi.fn();
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin(beginInput);

    await run.progress!({ usage: { inputTokens: 30, outputTokens: 12 } });

    expect(updatedFields(0)).toEqual({
      inputTokens: 30,
      outputTokens: 12,
      totalTokens: 42,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      // The run said it is alive: the sweep counts from here.
      lastProgressAt: expect.any(Date),
    });
    // Only a running row: a claimed or finished row keeps its usage.
    expect(mocks.updateWhere).toHaveBeenCalledWith({
      op: "and",
      args: [
        { op: "eq", col: "id", val: run.id },
        { op: "eq", col: "status", val: "running" },
      ],
    });
    expect(settleUsage).not.toHaveBeenCalled();
    expect(auditActions()).toEqual([]);
  });
});

describe("stepwise holds", () => {
  const workload = { inputTokens: 2_000, steps: 8, outputTokens: 1_024 };

  it("admits on the first step and grows the hold one step at a time", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({
      allowed: true,
      estimated: money(100, "MNT"),
    });
    const extendHold = vi.fn().mockResolvedValue({
      allowed: true,
      estimated: money(40, "MNT"),
    });
    const executions = createExecutions({ checkEntitlement, extendHold });

    const run = await executions.begin({
      ...beginInput,
      requestId: "req-1",
      workload,
      stepwise: true,
    });
    expect(checkEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ workload: { ...workload, steps: 1 } })
    );

    const next = { inputTokens: 2_500, steps: 1, outputTokens: 1_024 };
    expect(await run.extend!({ workload: next })).toEqual({
      allowed: true,
      estimated: money(40, "MNT"),
      usingTrialCredits: false,
    });
    expect(extendHold).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "u-1",
      capability: "support.reply",
      requestId: "req-1",
      model: "google/gemini-2.5-flash",
      workload: next,
    });
    await run.extend!({ workload: next });
    // The row's hold grows in the database, step by step, only while it
    // is running and only in the currency it already holds.
    const grow = {
      reservedMicros: {
        op: "sql",
        text: "coalesce(?, 0) + ?",
        values: ["reserved_micros", 40],
      },
      currency: "MNT",
      lastProgressAt: expect.any(Date),
    };
    expect(updatedFields(0)).toEqual(grow);
    expect(updatedFields(1)).toEqual(grow);
    expect(mocks.updateWhere).toHaveBeenLastCalledWith({
      op: "and",
      args: [
        { op: "eq", col: "id", val: run.id },
        { op: "eq", col: "status", val: "running" },
        {
          op: "or",
          args: [
            { op: "isNull", col: "currency" },
            { op: "eq", col: "currency", val: "MNT" },
          ],
        },
      ],
    });
  });

  it("reports trial credits once an extension needs the trial grant", async () => {
    const settleUsage = vi.fn().mockResolvedValue({});
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({
        allowed: true,
        estimated: money(100, "MNT"),
        usingTrialCredits: false,
      }),
      extendHold: vi.fn().mockResolvedValue({
        allowed: true,
        estimated: money(40, "MNT"),
        usingTrialCredits: true,
      }),
      settleUsage,
    });
    const run = await executions.begin({
      ...beginInput,
      workload,
      stepwise: true,
    });
    expect(run.usingTrialCredits).toBe(false);

    expect(await run.extend!({ workload: { steps: 1 } })).toMatchObject({
      usingTrialCredits: true,
    });
    expect(run.usingTrialCredits).toBe(true);

    await run.complete({ usage: { inputTokens: 10, outputTokens: 5 } });
    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({ usingTrialCredits: true })
    );
  });

  it("passes a refused extension back and holds nothing more", async () => {
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
      extendHold: vi.fn().mockResolvedValue({
        allowed: false,
        code: "insufficient_credits",
        reason: "Not enough",
      }),
    });
    const run = await executions.begin({
      ...beginInput,
      workload,
      stepwise: true,
    });

    expect(await run.extend!({ workload: { steps: 1 } })).toEqual({
      allowed: false,
      code: "insufficient_credits",
      reason: "Not enough",
      estimated: undefined,
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("holds the whole workload at admission without an extendHold port", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({ allowed: true });
    const executions = createExecutions({ checkEntitlement });

    const run = await executions.begin({
      ...beginInput,
      workload,
      stepwise: true,
    });

    expect(checkEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ workload })
    );
    // Already held: every extension is allowed and writes nothing.
    expect(await run.extend!({ workload: { steps: 1 } })).toEqual({
      allowed: true,
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("holds the whole workload when the run is not stepwise", async () => {
    const checkEntitlement = vi.fn().mockResolvedValue({ allowed: true });
    const extendHold = vi.fn();
    const executions = createExecutions({ checkEntitlement, extendHold });

    const run = await executions.begin({ ...beginInput, workload });

    expect(checkEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ workload })
    );
    expect(await run.extend!({ workload: { steps: 1 } })).toEqual({
      allowed: true,
    });
    expect(extendHold).not.toHaveBeenCalled();
  });

  it("never extends a fixed price", async () => {
    const extendHold = vi.fn();
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
      extendHold,
    });

    const run = await executions.begin({
      ...beginInput,
      workload,
      stepwise: true,
      price: money(500, "MNT"),
    });

    expect(await run.extend!({ workload: { steps: 1 } })).toEqual({
      allowed: true,
    });
    expect(extendHold).not.toHaveBeenCalled();
  });

  it("refuses to extend a refused run", async () => {
    const extendHold = vi.fn();
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({
        allowed: false,
        code: "allowance_depleted",
        reason: "Out",
      }),
      extendHold,
    });

    const run = await executions.begin({ ...beginInput, stepwise: true });

    expect(await run.extend!({ workload: { steps: 1 } })).toEqual({
      allowed: false,
      code: "allowance_depleted",
      reason: "Out",
    });
    expect(extendHold).not.toHaveBeenCalled();
  });
});

describe("a run that says it is alive", () => {
  it("keeps its hold from lapsing", async () => {
    const keepHold = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
      keepHold,
    });
    const run = await executions.begin({ ...beginInput, requestId: "req-9" });

    await run.progress!({ usage: undefined });

    expect(keepHold).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      requestId: "req-9",
    });
  });

  it("still records its progress when the hold cannot be kept", async () => {
    const executions = createExecutions({
      checkEntitlement: vi.fn().mockResolvedValue({ allowed: true }),
      keepHold: vi.fn().mockRejectedValue(new Error("db down")),
    });
    const run = await executions.begin(beginInput);

    await expect(run.progress!({ usage: undefined })).resolves.toBeUndefined();
    expect(updatedFields(0)).toMatchObject({
      lastProgressAt: expect.any(Date),
    });
  });
});

describe("the model a run settles against", () => {
  it("is the one admission priced when the reported id has no price, with that id kept beside it", async () => {
    const settleUsage = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin({
      ...beginInput,
      metadata: { feature: "reply" },
    });

    await run.complete({
      model: "gemini-2.5-flash-001",
      usage: { totalTokens: 10 },
    });

    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "google/gemini-2.5-flash",
        metadata: { feature: "reply", reportedModel: "gemini-2.5-flash-001" },
      })
    );
    expect(updatedFields(0)).toMatchObject({
      status: "settling",
      model: "google/gemini-2.5-flash",
    });
  });

  it("is the reported one when admission was given none", async () => {
    const settleUsage = vi.fn().mockResolvedValue(undefined);
    const executions = createExecutions({ settleUsage });
    const run = await executions.begin({ ...beginInput, model: undefined });

    await run.complete({ model: "google/gemini-2.5-pro" });

    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({ model: "google/gemini-2.5-pro" })
    );
  });
});

describe("a settlement that failed", () => {
  it("says the charge is owed and will be settled later, with the cause", async () => {
    const cause = new Error("db down");
    const executions = createExecutions({
      settleUsage: vi.fn().mockRejectedValue(cause),
    });
    const run = await executions.begin(beginInput);

    const error = await run
      .complete({ usage: { totalTokens: 10 } })
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(SettlementPendingError);
    expect((error as SettlementPendingError).message).toBe("db down");
    expect((error as SettlementPendingError).cause).toBe(cause);
  });
});

describe("reconcile", () => {
  const settlingRow = (over: Record<string, unknown> = {}) => ({
    id: "e-1",
    workspaceId: "ws-1",
    userId: "u-1",
    capability: "support.reply",
    requestId: "req-1",
    status: "settling",
    model: "google/gemini-2.5-flash",
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    startedAt: new Date(Date.now() - 60_000),
    metadata: null,
    ...over,
  });

  it("confirms a settling row whose charge the ledger already holds — without charging again", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow()]);
    const settleUsage = vi.fn();
    const executions = createExecutions({
      settleUsage,
      findSettlement: vi.fn().mockResolvedValue({ charged: money(42, "MNT") }),
    });

    const r = await executions.reconcile("e-1");

    expect(r).toEqual({ action: "confirmed", charged: money(42, "MNT") });
    expect(settleUsage).not.toHaveBeenCalled();
    expect(updatedFields(0)).toMatchObject({
      status: "succeeded",
      chargedMicros: 42,
    });
    expect(auditActions()).toEqual(["execution.reconciled"]);
  });

  it("re-runs settlement from the recorded usage when the ledger has no charge", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow()]);
    const settleUsage = vi.fn().mockResolvedValue({ charged: money(7, "MNT") });
    const executions = createExecutions({
      settleUsage,
      findSettlement: vi.fn().mockResolvedValue(null),
    });

    const r = await executions.reconcile("e-1");

    expect(r).toEqual({ action: "settled", charged: money(7, "MNT") });
    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "req-1",
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
      })
    );
    expect(updatedFields(0)).toMatchObject({
      status: "succeeded",
      chargedMicros: 7,
    });
  });

  it("moves a row whose settlement throws to the back of the sweep, and rethrows", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow()]);
    const executions = createExecutions({
      settleUsage: vi.fn().mockRejectedValue(new Error("unknown model")),
      findSettlement: vi.fn().mockResolvedValue(null),
    });

    await expect(executions.reconcile("e-1")).rejects.toThrow("unknown model");

    // Heard from now: the sweep, which takes the longest-silent rows
    // first, reaches the others before it comes back to this one.
    expect(updatedFields(0)).toEqual({ lastProgressAt: expect.any(Date) });
    expect(mocks.updateWhere).toHaveBeenCalledWith({
      op: "and",
      args: [
        { op: "eq", col: "id", val: "e-1" },
        { op: "eq", col: "status", val: "settling" },
      ],
    });
  });

  it("settles a platform-paid row as one, from the payer the row holds", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow({ billTo: "platform" })]);
    const settleUsage = vi.fn().mockResolvedValue({ charged: money(0, "MNT") });
    const executions = createExecutions({
      settleUsage,
      findSettlement: vi.fn().mockResolvedValue(null),
    });

    await executions.reconcile("e-1");

    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: "req-1", billTo: "platform" })
    );
  });

  it("refuses to guess when no findSettlement port is bound", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow()]);
    const settleUsage = vi.fn();
    const executions = createExecutions({ settleUsage });

    const r = await executions.reconcile("e-1");

    expect(r.action).toBe("noop");
    expect(settleUsage).not.toHaveBeenCalled();
    // Nothing about the run changes. The row is only marked as heard
    // from, so the sweep reaches the rows behind it.
    expect(mocks.updateSet.mock.calls).toEqual([
      [{ lastProgressAt: expect.any(Date) }],
    ]);
  });

  it("charges an abandoned running row the usage its progress recorded", async () => {
    mocks.selectRows.mockResolvedValue([
      settlingRow({
        status: "running",
        startedAt: new Date(Date.now() - 3_600_000),
      }),
    ]);
    const releaseHold = vi.fn();
    const settleUsage = vi.fn().mockResolvedValue({ charged: money(9, "MNT") });
    const executions = createExecutions({ releaseHold, settleUsage });

    const r = await executions.reconcile("e-1", {
      abandonRunningAfterMs: 600_000,
    });

    expect(r).toEqual({ action: "settled", charged: money(9, "MNT") });
    expect(updatedFields(0)).toMatchObject({ status: "settling" });
    expect(settleUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "req-1",
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
      })
    );
    expect(updatedFields(1)).toMatchObject({
      status: "succeeded",
      chargedMicros: 9,
    });
    expect(releaseHold).not.toHaveBeenCalled();
  });

  it("abandons a running row past the cutoff and releases its hold", async () => {
    mocks.selectRows.mockResolvedValue([
      settlingRow({
        status: "running",
        startedAt: new Date(Date.now() - 3_600_000),
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      }),
    ]);
    const releaseHold = vi.fn();
    const executions = createExecutions({ releaseHold });

    const r = await executions.reconcile("e-1", {
      abandonRunningAfterMs: 600_000,
    });

    expect(r).toEqual({ action: "abandoned" });
    expect(updatedFields(0)).toMatchObject({ status: "failed" });
    expect(releaseHold).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      requestId: "req-1",
    });
  });

  it("leaves a running row alone without a cutoff, and terminal rows always", async () => {
    mocks.selectRows.mockResolvedValue([settlingRow({ status: "running" })]);
    const executions = createExecutions({ releaseHold: vi.fn() });
    expect(await executions.reconcile("e-1")).toEqual({
      action: "noop",
      status: "running",
    });

    mocks.selectRows.mockResolvedValue([settlingRow({ status: "succeeded" })]);
    expect(await executions.reconcile("e-1")).toEqual({
      action: "noop",
      status: "succeeded",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("reports a missing execution", async () => {
    mocks.selectRows.mockResolvedValue([]);
    const executions = createExecutions();
    expect(await executions.reconcile("nope")).toEqual({
      action: "noop",
      status: "missing",
    });
  });
});
