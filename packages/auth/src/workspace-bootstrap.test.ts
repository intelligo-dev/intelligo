import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearBackgroundTaskRunner,
  setBackgroundTaskRunner,
} from "@intelligo-dev/core/request-context";

import {
  clearPersonalWorkspaceName,
  clearWorkspaceCreatedHandler,
  personalWorkspaceName,
  runWorkspaceCreated,
  setPersonalWorkspaceName,
  setWorkspaceCreatedDelivery,
  setWorkspaceCreatedHandler,
  workspaceCreated,
} from "./workspace-bootstrap";

const created = { workspaceId: "ws-1", userId: "u-1", email: "a@b.test" };

afterEach(() => {
  clearBackgroundTaskRunner();
});

describe("workspaceCreated", () => {
  it("hands the bootstrap to the background runner so it outlives the response", async () => {
    const runner = vi.fn();
    setBackgroundTaskRunner(runner);
    let finish!: () => void;
    const handler = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve))
    );

    workspaceCreated(created, handler);

    expect(handler).toHaveBeenCalledWith(created);
    expect(runner).toHaveBeenCalledTimes(1);
    finish();
    await expect(runner.mock.calls[0]![0]).resolves.toBeUndefined();
  });

  it("does not reject when the bootstrap fails", async () => {
    const runner = vi.fn();
    setBackgroundTaskRunner(runner);

    workspaceCreated(created, () => Promise.reject(new Error("down")));

    await expect(runner.mock.calls[0]![0]).resolves.toBeUndefined();
  });

  it("does nothing without a handler", () => {
    const runner = vi.fn();
    setBackgroundTaskRunner(runner);

    workspaceCreated(created, null);

    expect(runner).not.toHaveBeenCalled();
  });
});

describe("a bootstrap delivered through the product's queue", () => {
  afterEach(() => {
    setWorkspaceCreatedDelivery(null);
    clearWorkspaceCreatedHandler();
  });

  /** Runs what was handed to the background runner, to its end. */
  function background() {
    const runner = vi.fn();
    setBackgroundTaskRunner(runner);
    return () => runner.mock.calls[0]![0] as Promise<unknown>;
  }

  it("hands the workspace to the delivery and does not run the handler itself", async () => {
    const done = background();
    const handler = vi.fn(async () => {});
    const deliver = vi.fn(async () => {});
    setWorkspaceCreatedHandler(handler);
    setWorkspaceCreatedDelivery(deliver);

    workspaceCreated(created);
    await done();

    expect(deliver).toHaveBeenCalledWith(created);
    expect(handler).not.toHaveBeenCalled();
  });

  it("runs the handler itself when the delivery cannot take it, so a new workspace is never left out", async () => {
    const done = background();
    const handler = vi.fn(async () => {});
    setWorkspaceCreatedHandler(handler);
    setWorkspaceCreatedDelivery(() => Promise.reject(new Error("queue down")));

    workspaceCreated(created);
    await done();

    expect(handler).toHaveBeenCalledWith(created);
  });

  it("delivers nothing when the product bound no handler", () => {
    const runner = vi.fn();
    setBackgroundTaskRunner(runner);
    const deliver = vi.fn(async () => {});
    setWorkspaceCreatedDelivery(deliver);

    workspaceCreated(created);

    expect(runner).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe("runWorkspaceCreated", () => {
  afterEach(clearWorkspaceCreatedHandler);

  it("runs the bound handler and lets its failure through, for a queue to retry", async () => {
    setWorkspaceCreatedHandler(() => Promise.reject(new Error("down")));
    await expect(runWorkspaceCreated(created)).rejects.toThrow("down");

    const handler = vi.fn(async () => {});
    setWorkspaceCreatedHandler(handler);
    await runWorkspaceCreated(created);
    expect(handler).toHaveBeenCalledWith(created);
  });

  it("refuses a payload that is not a created workspace", async () => {
    setWorkspaceCreatedHandler(vi.fn(async () => {}));
    await expect(runWorkspaceCreated({ workspaceId: "ws-1" })).rejects.toThrow(
      /workspaceId, userId and email/
    );
  });

  it("does nothing without a handler", async () => {
    await expect(runWorkspaceCreated(created)).resolves.toBeUndefined();
  });
});

describe("personalWorkspaceName", () => {
  afterEach(clearPersonalWorkspaceName);

  const user = { name: "Ada", email: "ada@example.test" };

  it('is "<name>\'s Workspace" until the composition root names it', () => {
    expect(personalWorkspaceName(user)).toBe("Ada's Workspace");
    expect(personalWorkspaceName({ name: null, email: user.email })).toBe(
      "User's Workspace"
    );
  });

  it("is what the product returns for the user", () => {
    setPersonalWorkspaceName(({ name }) => `${name} · family`);
    expect(personalWorkspaceName(user)).toBe("Ada · family");
  });

  it("falls back when the product returns nothing", () => {
    setPersonalWorkspaceName(() => "   ");
    expect(personalWorkspaceName(user)).toBe("Ada's Workspace");
  });
});
