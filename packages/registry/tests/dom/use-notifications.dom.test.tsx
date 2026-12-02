/**
 * The bell asks the server once a minute. A tab nobody is looking at
 * has no bell to keep current: it stops asking, and asks once when the
 * person comes back, where it used to ask from every open tab for as
 * long as the browser stayed open.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  getUnreadCount: vi.fn(async () => ({ success: true, data: 0 })),
  getUnreadNotifications: vi.fn(async () => ({ success: true, data: [] })),
  markAllNotificationsRead: vi.fn(),
  markNotificationRead: vi.fn(),
}));
vi.mock("@/actions/notifications", () => actions);

import { useNotifications } from "../../base/notifications/hooks/use-notifications";

const asked = () => actions.getUnreadCount.mock.calls.length;
const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  return act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  await setVisibility("visible");
  actions.getUnreadCount.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("useNotifications", () => {
  it("asks once a minute while the tab is in view", async () => {
    renderHook(() => useNotifications({ initialNotifications: [] }));

    await elapse(59_999);
    expect(asked()).toBe(0);
    await elapse(1);
    expect(asked()).toBe(1);
    await elapse(60_000);
    expect(asked()).toBe(2);
  });

  it("does not ask from a tab that is hidden", async () => {
    renderHook(() => useNotifications({ initialNotifications: [] }));
    await setVisibility("hidden");

    await elapse(10 * 60_000);

    expect(asked()).toBe(0);
  });

  it("asks once on coming back, when a minute or more went by unasked", async () => {
    renderHook(() => useNotifications({ initialNotifications: [] }));
    await setVisibility("hidden");
    await elapse(5 * 60_000);

    await setVisibility("visible");

    expect(asked()).toBe(1);
  });

  it("does not ask again for a glance away shorter than the interval", async () => {
    renderHook(() => useNotifications({ initialNotifications: [] }));
    await elapse(60_000);
    expect(asked()).toBe(1);

    await setVisibility("hidden");
    await elapse(5_000);
    await setVisibility("visible");

    expect(asked()).toBe(1);
  });

  it("still skips a tick while paused", async () => {
    renderHook(() =>
      useNotifications({ initialNotifications: [], paused: true })
    );

    await elapse(3 * 60_000);

    expect(asked()).toBe(0);
  });
});
