/**
 * The `/` and `@` picker is worked from the keyboard without the caret
 * leaving the composer: the arrows move through it, Enter and Tab take
 * the highlighted entry, Escape closes it, and the textarea tells a
 * screen reader which entry that is.
 */

import { useRef, useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderItem } from "./render";

const ran = vi.fn();

vi.mock("@/lib/chat-config", () => ({
  chatConfig: {
    commands: [
      { id: "summarize", labelKey: "cmd.summarize", insert: "Summarize: " },
      { id: "translate", labelKey: "cmd.translate", insert: "Translate: " },
      { id: "reset", labelKey: "cmd.reset", run: () => ran() },
    ],
  },
}));

const { ComposerMenu } =
  await import("../../base/ui/ai-composer-menu/ai-composer-menu");
const { useComposerMenu } =
  await import("../../base/chat/hooks/use-composer-menu");

const messages = {
  cmd: { summarize: "Summarize", translate: "Translate", reset: "Start over" },
};

const submitted = vi.fn();

function Composer() {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menu = useComposerMenu({
    value,
    setValue,
    conversationId: "c-1",
    send: () => {},
    textareaRef,
  });
  return (
    <div className="relative">
      <textarea
        ref={textareaRef}
        aria-label="Message"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (menu.onKeyDown(event)) return;
          if (event.key === "Enter") submitted(value);
        }}
        onKeyUp={menu.refresh}
        {...menu.textareaProps}
      />
      <ComposerMenu
        open={menu.open}
        options={menu.options}
        query={menu.query}
        onSelect={menu.select}
        emptyLabel="Nothing found"
        activeValue={menu.activeValue}
        onActiveChange={menu.setActiveValue}
        onElements={menu.onElements}
      />
    </div>
  );
}

const box = () => screen.getByLabelText<HTMLTextAreaElement>("Message");
const highlighted = () =>
  screen
    .getAllByRole("option")
    .filter((option) => option.getAttribute("aria-selected") === "true")
    // The label, without the `/id` line under it.
    .map((option) => option.querySelector("span span")?.textContent);

async function open() {
  const user = userEvent.setup();
  renderItem(<Composer />, messages);
  await user.click(box());
  await user.keyboard("/");
  await screen.findByRole("listbox");
  return user;
}

describe("the composer menu from the keyboard", () => {
  it("opens with its first entry highlighted, and says so on the textarea", async () => {
    await open();

    expect(highlighted()).toEqual(["Summarize"]);
    expect(box().getAttribute("aria-expanded")).toBe("true");
    expect(box().getAttribute("aria-controls")).toBe(
      screen.getByRole("listbox").id
    );
    const active = box().getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    expect(document.getElementById(active!)?.textContent).toContain(
      "Summarize"
    );
  });

  it("moves down and up through the entries, round the ends", async () => {
    const user = await open();

    await user.keyboard("{ArrowDown}");
    expect(highlighted()).toEqual(["Translate"]);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(highlighted()).toEqual(["Summarize"]);
    await user.keyboard("{ArrowUp}");
    expect(highlighted()).toEqual(["Start over"]);
    expect(
      document.getElementById(box().getAttribute("aria-activedescendant")!)
        ?.textContent
    ).toContain("Start over");
    // The caret stayed in the composer throughout.
    expect(document.activeElement).toBe(box());
  });

  it("takes the highlighted entry on Enter, without sending the message", async () => {
    const user = await open();
    submitted.mockClear();

    await user.keyboard("{ArrowDown}{Enter}");

    expect(box().value).toBe("Translate: ");
    expect(submitted).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box().getAttribute("aria-expanded")).toBe("false");
    expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("takes the highlighted entry on Tab, and runs a command that has something to run", async () => {
    const user = await open();
    ran.mockClear();

    await user.keyboard("{ArrowUp}{Tab}");

    expect(ran).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(box());
  });

  it("highlights the first entry that still matches as the reader types", async () => {
    const user = await open();

    await user.keyboard("{ArrowDown}{ArrowDown}");
    await user.keyboard("tr");

    expect(highlighted()).toEqual(["Translate"]);
    await user.keyboard("{Enter}");
    expect(box().value).toBe("Translate: ");
  });

  it("closes on Escape and leaves the text, and Enter then sends", async () => {
    const user = await open();
    submitted.mockClear();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box().value).toBe("/");

    await user.keyboard("{Enter}");
    expect(submitted).toHaveBeenCalledWith("/");
  });

  it("leaves the keys alone while an input method is composing", async () => {
    await open();
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });

    box().dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(box().value).toBe("/");
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("leaves the arrows to the textarea while the menu is closed", async () => {
    const user = userEvent.setup();
    renderItem(<Composer />, messages);
    await user.click(box());
    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      bubbles: true,
      cancelable: true,
    });

    box().dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(box().getAttribute("aria-expanded")).toBe("false");
  });
});
