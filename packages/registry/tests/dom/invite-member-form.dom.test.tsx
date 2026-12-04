/**
 * The invite form, typed into and submitted: what the action refuses
 * is shown under the field, the button says it is working while the
 * action runs, and a sent invitation leaves the form empty.
 */

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../base/team-settings/messages/en.json";
import { renderItem } from "./render";

const inviteMember = vi.fn();
const toastSuccess = vi.fn();

vi.mock("@/actions/team", () => ({
  inviteMember: (input: unknown) => inviteMember(input),
}));
vi.mock("sonner", () => ({
  toast: { success: (message: string) => toastSuccess(message) },
}));

const { InviteMemberForm } =
  await import("../../base/team-settings/components/invite-member-form");

const show = () => renderItem(<InviteMemberForm />, { "team-settings": en });

const email = () => screen.getByLabelText<HTMLInputElement>("Email");
const submit = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: /Send invitation|Sending/,
  });

beforeEach(() => {
  inviteMember.mockReset();
  toastSuccess.mockReset();
});

describe("InviteMemberForm", () => {
  it("sends the address typed and the role shown", async () => {
    inviteMember.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    show();

    await user.type(email(), "new@example.com");
    await user.click(submit());

    await waitFor(() =>
      expect(inviteMember).toHaveBeenCalledWith({
        email: "new@example.com",
        role: "member",
      })
    );
  });

  it("shows what the action refused, and keeps the address for a second try", async () => {
    inviteMember.mockResolvedValue({
      success: false,
      error: "That address already has an invitation.",
    });
    const user = userEvent.setup();
    show();

    await user.type(email(), "again@example.com");
    await user.click(submit());

    expect(
      await screen.findByText("That address already has an invitation.")
    ).toBeTruthy();
    expect(email().value).toBe("again@example.com");
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("announces a refusal, and ties it to the field it is about", async () => {
    inviteMember.mockResolvedValue({
      success: false,
      error: "That address already has an invitation.",
    });
    const user = userEvent.setup();
    show();
    expect(email().getAttribute("aria-invalid")).toBeNull();
    expect(email().getAttribute("aria-describedby")).toBeNull();

    await user.type(email(), "again@example.com");
    await user.click(submit());

    // An alert is read out when it appears; a plain paragraph is not.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("That address already has an invitation.");
    expect(email().getAttribute("aria-invalid")).toBe("true");
    expect(email().getAttribute("aria-describedby")).toBe(alert.id);
    expect(alert.id).not.toBe("");
  });

  it("keeps the field focusable while the action runs", async () => {
    let finish: (value: { success: true }) => void = () => {};
    inviteMember.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const user = userEvent.setup();
    show();

    await user.type(email(), "slow@example.com{Enter}");

    // A disabled field drops the focus a keyboard user sent the form
    // from; a read-only one keeps it and still cannot be changed.
    await waitFor(() => expect(email().readOnly).toBe(true));
    expect(email().disabled).toBe(false);
    expect(document.activeElement).toBe(email());

    finish({ success: true });
    await waitFor(() => expect(email().readOnly).toBe(false));
  });

  it("says it is sending while the action runs, and cannot be sent twice", async () => {
    let finish: (value: { success: true }) => void = () => {};
    inviteMember.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const user = userEvent.setup();
    show();

    await user.type(email(), "slow@example.com");
    await user.click(submit());

    await waitFor(() => expect(submit().textContent).toBe("Sending…"));
    expect(submit().disabled).toBe(true);

    finish({ success: true });
    await waitFor(() => expect(submit().textContent).toBe("Send invitation"));
    expect(inviteMember).toHaveBeenCalledTimes(1);
  });

  it("empties the form and says who was invited once it is sent", async () => {
    inviteMember.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    show();

    await user.type(email(), "sent@example.com");
    await user.click(submit());

    await waitFor(() => expect(email().value).toBe(""));
    expect(toastSuccess).toHaveBeenCalledWith(
      "Invitation sent to sent@example.com"
    );
  });

  it("clears an earlier refusal when the form is sent again", async () => {
    inviteMember
      .mockResolvedValueOnce({ success: false, error: "Not this one." })
      .mockResolvedValueOnce({ success: true });
    const user = userEvent.setup();
    show();

    await user.type(email(), "x@example.com");
    await user.click(submit());
    expect(await screen.findByText("Not this one.")).toBeTruthy();

    await user.click(submit());
    await waitFor(() => expect(screen.queryByText("Not this one.")).toBeNull());
  });
});
