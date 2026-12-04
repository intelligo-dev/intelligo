/**
 * An edit in the canvas that has not been saved is not dropped by a
 * click elsewhere: closing the canvas or opening another document asks
 * first, and offers to save, to discard or to go on editing; leaving
 * the page asks too.
 */

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import en from "../../base/chat/messages/en.json";
import { renderItem } from "./render";

const { useCanvasGuard } =
  await import("../../base/chat/components/canvas-guard");

function Harness({
  onClose,
  save,
}: {
  onClose: () => void;
  save: () => Promise<boolean>;
}) {
  const guard = useCanvasGuard();
  guard.saveRef.current = save;
  return (
    <>
      <button type="button" onClick={() => guard.setDirty(true)}>
        edit
      </button>
      <button type="button" onClick={() => guard.run(onClose)}>
        close
      </button>
      <output>{guard.dirty ? "dirty" : "clean"}</output>
      {guard.dialog}
    </>
  );
}

function show(save: () => Promise<boolean> = async () => true) {
  const onClose = vi.fn();
  const user = userEvent.setup();
  renderItem(<Harness onClose={onClose} save={save} />, { chat: en });
  return { onClose, user };
}

const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole("button", { name }));

/** Whether the page would be asked before unloading. */
function unloadAsks(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("the canvas's unsaved edit", () => {
  it("is nothing to ask about while there is none", async () => {
    const { onClose, user } = show();

    await press(user, "close");

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(unloadAsks()).toBe(false);
  });

  it("asks before the canvas closes, and closes nothing until answered", async () => {
    const { onClose, user } = show();
    await press(user, "edit");

    await press(user, "close");

    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Save your changes?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes on editing: the edit stays, and the next close asks again", async () => {
    const { onClose, user } = show();
    await press(user, "edit");
    await press(user, "close");

    await press(user, "Keep editing");

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("dirty")).toBeTruthy();
    await press(user, "close");
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("discards: the canvas closes and the edit is gone", async () => {
    const save = vi.fn(async () => true);
    const { onClose, user } = show(save);
    await press(user, "edit");
    await press(user, "close");

    await press(user, "Discard");

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText("clean")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("saves, then closes", async () => {
    const save = vi.fn(async () => true);
    const { onClose, user } = show(save);
    await press(user, "edit");
    await press(user, "close");

    await press(user, "Save");

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByText("clean")).toBeTruthy();
  });

  it("keeps the canvas and the edit when the save is refused", async () => {
    const { onClose, user } = show(async () => false);
    await press(user, "edit");
    await press(user, "close");

    await press(user, "Save");

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("dirty")).toBeTruthy();
  });

  it("asks before the page is left, only while there is an edit", async () => {
    const { user } = show();
    expect(unloadAsks()).toBe(false);

    await press(user, "edit");
    expect(unloadAsks()).toBe(true);

    await press(user, "close");
    await press(user, "Discard");
    await waitFor(() => expect(unloadAsks()).toBe(false));
  });
});
