/**
 * Removing a member is confirmed in a dialog that can be backed out of:
 * it names who is leaving, has a Cancel, closes once the member is
 * gone, and stays open with the reason when the action refuses. It used
 * to be a dialog with one button and no way out but Escape, which
 * stayed on screen after the removal.
 */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/team-settings/messages/en.json";
import { renderItem } from "./render";

const actions = vi.hoisted(() => ({
  removeMember: vi.fn(),
  transferOwnership: vi.fn(),
  updateMemberRole: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/actions/team", () => actions);
vi.mock("sonner", () => ({ toast }));

const { MemberList } =
  await import("../../base/team-settings/components/member-list");

const members = [
  {
    id: "m-owner",
    userId: "u-owner",
    role: "owner",
    user: { name: "Olga Owner", email: "olga@example.test" },
  },
  {
    id: "m-ada",
    userId: "u-ada",
    role: "member",
    user: { name: "Ada Member", email: "ada@example.test" },
  },
];

const show = () =>
  renderItem(
    <MemberList members={members as never} currentUserId="u-owner" canManage />,
    { "team-settings": en }
  );

const copy = en.memberList.removeDialog;
const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: copy.trigger }));
  return screen.findByRole("alertdialog");
};

beforeEach(() => {
  for (const mock of [...Object.values(actions), ...Object.values(toast)]) {
    mock.mockReset();
  }
});

describe("MemberList: removing a member", () => {
  it("asks first, naming who is leaving, and offers a way back", async () => {
    const user = userEvent.setup();
    show();

    const dialog = await openDialog(user);

    expect(dialog.textContent).toContain("Ada Member");
    expect(
      within(dialog).getByRole("button", { name: copy.cancel })
    ).toBeTruthy();
    expect(actions.removeMember).not.toHaveBeenCalled();
  });

  it("removes nobody when cancelled", async () => {
    const user = userEvent.setup();
    show();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole("button", { name: copy.cancel }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(actions.removeMember).not.toHaveBeenCalled();
  });

  it("closes once the member is removed", async () => {
    actions.removeMember.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    show();
    const dialog = await openDialog(user);

    await user.click(
      within(dialog).getByRole("button", { name: copy.confirm })
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(actions.removeMember).toHaveBeenCalledWith("m-ada");
    expect(toast.success).toHaveBeenCalled();
  });

  it("stays open, with the reason, when the action refuses", async () => {
    actions.removeMember.mockResolvedValue({
      success: false,
      error: "The last owner cannot be removed.",
    });
    const user = userEvent.setup();
    show();
    const dialog = await openDialog(user);

    await user.click(
      within(dialog).getByRole("button", { name: copy.confirm })
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The last owner cannot be removed."
      )
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});
