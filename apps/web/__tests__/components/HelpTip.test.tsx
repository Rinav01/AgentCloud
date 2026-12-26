import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HelpTip from "@/components/ui/HelpTip";

const rect = (left: number, width = 20) =>
  ({ left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;

describe("HelpTip stays on screen (audit O19)", () => {
  const originalWidth = window.innerWidth;
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true });
  });

  function openAt(iconLeft: number, viewport: number, align?: "left" | "right") {
    Object.defineProperty(window, "innerWidth", { value: viewport, configurable: true });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect(iconLeft));
    render(<HelpTip title="Why is this paused?" body="Because." align={align} />);
    fireEvent.click(screen.getByRole("button", { name: /Help: Why is this paused/i }));
    return screen.getByRole("dialog", { name: "Why is this paused?" });
  }

  it("moves left when the icon is near the right edge of a phone", () => {
    // Icon at x=250 on a 390px screen: a 288px popover would end at 538px.
    const dialog = openAt(250, 390);
    // It must end at 390 - 8 = 382, so it starts at 94: 156px left of the icon.
    expect(dialog.style.left).toBe("-156px");
  });

  it("stays put when it already fits", () => {
    const dialog = openAt(40, 1440);
    expect(dialog.style.left).toBe("");
  });

  it("moves right when a right-aligned popover would cross the left edge", () => {
    // Right-aligned to an icon ending at x=40: it would start at 40 - 288 = -248.
    const dialog = openAt(20, 390, "right");
    expect(dialog.style.right).toBe("-256px");
  });
});
