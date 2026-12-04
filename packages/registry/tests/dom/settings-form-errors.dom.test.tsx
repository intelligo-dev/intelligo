/**
 * The profile and workspace forms, refused by their action: the reason
 * is announced when it appears and tied to the fields it is about, and
 * a field keeps its focus while the action runs.
 */

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import profileEn from "../../base/profile-settings/messages/en.json";
import workspaceEn from "../../base/workspace-settings/messages/en.json";
import { renderItem } from "./render";

const actions = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  deleteAccount: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}));
vi.mock("@/actions/profile", () => actions);
vi.mock("@/actions/workspace", () => actions);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ProfileSettingsForm } =
  await import("../../base/profile-settings/components/profile-settings-form");
const { WorkspaceSettingsForm } =
  await import("../../base/workspace-settings/components/workspace-settings-form");

const REFUSAL = "That name is taken.";
const refused = { success: false, error: REFUSAL };

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
});

function expectTied(field: HTMLElement, alert: HTMLElement) {
  expect(alert.textContent).toBe(REFUSAL);
  expect(alert.id).not.toBe("");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(field.getAttribute("aria-describedby")).toBe(alert.id);
}

describe("ProfileSettingsForm", () => {
  const show = () =>
    renderItem(
      <ProfileSettingsForm user={{ name: "Ada", email: "ada@example.test" }} />,
      { "profile-settings": profileEn }
    );
  const name = () =>
    screen.getByLabelText<HTMLInputElement>(profileEn.form.nameLabel);

  it("announces a refusal, and ties it to the name", async () => {
    actions.updateProfile.mockResolvedValue(refused);
    const user = userEvent.setup();
    show();
    expect(name().getAttribute("aria-describedby")).toBeNull();

    await user.type(name(), " Lovelace{Enter}");

    expectTied(name(), await screen.findByRole("alert"));
  });

  it("keeps the name focused while it saves", async () => {
    let finish: (value: unknown) => void = () => {};
    actions.updateProfile.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const user = userEvent.setup();
    show();

    await user.type(name(), " Lovelace{Enter}");

    await waitFor(() => expect(name().readOnly).toBe(true));
    expect(name().disabled).toBe(false);
    expect(document.activeElement).toBe(name());
    finish(refused);
    await waitFor(() => expect(name().readOnly).toBe(false));
  });
});

describe("WorkspaceSettingsForm", () => {
  const show = (canEdit = true) =>
    renderItem(
      <WorkspaceSettingsForm
        workspace={{ id: "ws-1", name: "Acme", slug: "acme" }}
        canEdit={canEdit}
        canDelete={false}
      />,
      { "workspace-settings": workspaceEn }
    );
  const name = () =>
    screen.getByLabelText<HTMLInputElement>(workspaceEn.form.nameLabel);
  const slug = () =>
    screen.getByLabelText<HTMLInputElement>(workspaceEn.form.urlLabel);

  it("announces a refusal, and ties it to both fields it may be about", async () => {
    actions.updateWorkspace.mockResolvedValue(refused);
    const user = userEvent.setup();
    show();

    await user.type(name(), " Labs{Enter}");

    const alert = await screen.findByRole("alert");
    expectTied(name(), alert);
    expectTied(slug(), alert);
  });

  it("keeps a field focused while it saves, and still disables one a member may not edit", async () => {
    let finish: (value: unknown) => void = () => {};
    actions.updateWorkspace.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const user = userEvent.setup();
    const { unmount } = show();

    await user.type(slug(), "-labs{Enter}");

    await waitFor(() => expect(slug().readOnly).toBe(true));
    expect(slug().disabled).toBe(false);
    expect(document.activeElement).toBe(slug());
    finish(refused);
    await waitFor(() => expect(slug().readOnly).toBe(false));

    unmount();
    show(false);
    expect(name().disabled).toBe(true);
    expect(slug().disabled).toBe(true);
  });
});
