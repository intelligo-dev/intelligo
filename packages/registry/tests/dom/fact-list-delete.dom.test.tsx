/**
 * Deleting something the assistant remembers about a person cannot be
 * undone, and the button is a small icon beside each line: one click
 * used to delete. It asks first now, showing what would go.
 */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/privacy-settings/messages/en.json";
import { renderItem } from "./render";

const deleteFact = vi.fn();
const toastError = vi.fn();
vi.mock("@/actions/privacy", () => ({
  deleteFact: (id: string) => deleteFact(id),
}));
vi.mock("sonner", () => ({
  toast: { error: (message: string) => toastError(message) },
}));

const { FactList } =
  await import("../../base/privacy-settings/components/fact-list");

const facts = [
  { id: "f-sql", category: "skill", value: "SQL" },
  { id: "f-go", category: "skill", value: "Go" },
].map((fact) => ({
  userId: "u1",
  workspaceId: "w1",
  key: fact.id,
  confidence: 0.9,
  importance: 5,
  createdAt: new Date(0),
  ...fact,
}));

const show = () =>
  renderItem(<FactList initialFacts={facts as never} />, {
    "privacy-settings": en,
  });

const copy = en.factList.deleteDialog;
const ask = async (user: ReturnType<typeof userEvent.setup>) => {
  const [first] = screen.getAllByRole("button", {
    name: en.factList.deleteAria,
  });
  await user.click(first!);
  return screen.findByRole("alertdialog");
};

beforeEach(() => {
  deleteFact.mockReset();
  toastError.mockReset();
});

describe("FactList: deleting a fact", () => {
  it("asks first, showing the fact, and deletes nothing yet", async () => {
    const user = userEvent.setup();
    show();

    const dialog = await ask(user);

    expect(dialog.textContent).toContain("SQL");
    expect(deleteFact).not.toHaveBeenCalled();
    // Behind the open dialog, so hidden from the accessibility tree.
    expect(screen.getAllByRole("listitem", { hidden: true })).toHaveLength(2);
  });

  it("keeps the fact when cancelled", async () => {
    const user = userEvent.setup();
    show();
    const dialog = await ask(user);

    await user.click(within(dialog).getByRole("button", { name: copy.cancel }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteFact).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("deletes the one confirmed, and closes", async () => {
    deleteFact.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    show();
    const dialog = await ask(user);

    await user.click(
      within(dialog).getByRole("button", { name: copy.confirm })
    );

    await waitFor(() => expect(deleteFact).toHaveBeenCalledWith("f-sql"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("puts the fact back and says why when the action refuses", async () => {
    deleteFact.mockResolvedValue({ success: false, error: "Not yours." });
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
