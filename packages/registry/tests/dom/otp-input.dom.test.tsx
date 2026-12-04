/**
 * The one-time-code field, typed and pasted into: each slot has a name
 * a screen reader can say, a pasted code fills every slot and reports
 * the whole code once, and a rejected code is tied to its message.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { OTPInput } from "../../base/ui/otp-input/otp-input";

const slots = () => screen.getAllByRole<HTMLInputElement>("textbox");

/** The label names the group and its first slot; this is the slot. */
const named = (name: string) =>
  screen
    .getAllByLabelText(name)
    .filter((element) => element.tagName === "INPUT");

describe("OTPInput", () => {
  it("names the field on its first slot and each later slot by position", () => {
    render(<OTPInput length={4} />);

    expect(slots()).toHaveLength(4);
    expect(named("One-time code")).toEqual([slots()[0]]);
    expect(slots()[3]!.getAttribute("aria-label")).toBe("Character 4 of 4");
  });

  it("names the first slot from the visible label when there is one", () => {
    render(<OTPInput length={4} labels={{ label: "Code from your email" }} />);

    expect(named("Code from your email")).toEqual([slots()[0]]);
    expect(screen.queryByText("One-time code")).toBeNull();
  });

  it("takes a product's own slot names in place of the English ones", () => {
    render(
      <OTPInput
        length={2}
        labels={{ field: "Код", slot: (index) => `Орон ${index + 1}` }}
      />
    );

    expect(named("Код")).toEqual([slots()[0]]);
    expect(slots()[1]!.getAttribute("aria-label")).toBe("Орон 2");
  });

  it("moves to the next slot as each digit is typed and reports the code when full", async () => {
    const onValueChange = vi.fn();
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(
      <OTPInput
        length={4}
        onValueChange={onValueChange}
        onComplete={onComplete}
      />
    );

    await user.click(slots()[0]!);
    await user.keyboard("1234");

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith("1234"));
    expect(onValueChange).toHaveBeenLastCalledWith("1234");
    expect(slots().map((slot) => slot.value)).toEqual(["1", "2", "3", "4"]);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("fills every slot from one paste", async () => {
    const onComplete = vi.fn();
    render(<OTPInput length={6} onComplete={onComplete} />);

    // The DOM here builds no clipboard for a synthetic paste, so the
    // event carries the one the browser would.
    fireEvent.paste(slots()[0]!, {
      clipboardData: { getData: () => "482913" },
    });

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith("482913"));
    expect(
      slots()
        .map((slot) => slot.value)
        .join("")
    ).toBe("482913");
  });

  it("refuses a letter in a numeric code", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<OTPInput length={4} onValueChange={onValueChange} />);

    await user.click(slots()[0]!);
    await user.keyboard("a");

    expect(slots()[0]!.value).toBe("");
    expect(onValueChange).not.toHaveBeenCalledWith("a");
  });

  it("marks every slot invalid and shows the rejection where a reader is told of it", () => {
    render(
      <OTPInput length={4} invalid labels={{ error: "That code is wrong." }} />
    );

    const message = screen.getByText("That code is wrong.");
    expect(message.getAttribute("aria-live")).toBe("polite");
    for (const slot of slots()) {
      expect(slot.getAttribute("aria-invalid")).toBe("true");
    }
  });
});
