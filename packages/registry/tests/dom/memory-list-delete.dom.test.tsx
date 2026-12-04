/**
 * What the assistant kept from a person's conversations is theirs to
 * see and to delete: the privacy page lists each memory and asks before
 * one goes, as it does for a fact.
 */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/privacy-settings/messages/en.json";
import { renderItem } from "./render";

const deleteMemory = vi.fn();
const toastError = vi.fn();
vi.mock("@/actions/privacy", () => ({
  deleteMemory: (id: string) => deleteMemory(id),
}));
vi.mock("sonner", () => ({
  toast: { error: (message: string) => toastError(message) },
}));

const { MemoryList } =
  await import("../../base/privacy-settings/components/memory-list");

const memories = [
  { id: "m-course", kind: "decision", content: "Chose the evening course." },
  { id: "m-short", kind: "house_rule", content: "Prefers short answers." },
].map((memory) => ({ importance: 5, createdAt: new Date(0), ...memory }));

const show = (rows = memories) =>
  renderItem(<MemoryList initialMemories={rows} />, {
    "privacy-settings": en,
  });

const copy = en.memoryList.deleteDialog;
const ask = async (user: ReturnType<typeof userEvent.setup>) => {
  const [first] = screen.getAllByRole("button", {
    name: en.memoryList.deleteAria,
  });
  await user.click(first!);
  return screen.findByRole("alertdialog");
};

beforeEach(() => {
  deleteMemory.mockReset();
  toastError.mockReset();
});

describe("MemoryList", () => {
  it("shows each memory with its kind, named from the messages or in Title Case", () => {
    show();

    const [first, second] = screen.getAllByRole("listitem");
    expect(first!.textContent).toContain("Chose the evening course.");
    expect(first!.textContent).toContain("Decision");
    expect(second!.textContent).toContain("House Rule");
  });

  it("says so when there is none", () => {
    show([]);

    expect(screen.getByText(en.memoryList.empty)).toBeTruthy();
  });

  it("asks first, showing the memory, and deletes nothing yet", async () => {
    const user = userEvent.setup();
    show();

    const dialog = await ask(user);

    expect(dialog.textContent).toContain("Chose the evening course.");
    expect(deleteMemory).not.toHaveBeenCalled();
  });

  it("keeps the memory when cancelled", async () => {
    const user = userEvent.setup();
    show();
    const dialog = await ask(user);

    await user.click(within(dialog).getByRole("button", { name: copy.cancel }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteMemory).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("deletes the one confirmed, and closes", async () => {
    deleteMemory.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    show();
    const dialog = await ask(user);

    await user.click(
      within(dialog).getByRole("button", { name: copy.confirm })
    );

    await waitFor(() => expect(deleteMemory).toHaveBeenCalledWith("m-course"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("puts the memory back and says why when the action refuses", async () => {
    deleteMemory.mockResolvedValue({ success: false, error: "Not yours." });
    const user = userEvent.setup();
    show();
    const dialog = await ask(user);

    await user.click(
      within(dialog).getByRole("button", { name: copy.confirm })
    );

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Not yours."));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
