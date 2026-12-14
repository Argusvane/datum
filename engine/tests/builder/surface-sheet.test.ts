// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { SurfaceSheet } from "../../form-engine/builder/web-component/shared/surface-sheet.js";

/**
 * The phone sheet the Logic and Data surfaces share. The surfaces repaint and call `sync` after
 * every paint, so the sheet's grab button is reused from one draw to the next.
 */

afterEach(() => {
  document.body.replaceChildren();
});

function rig(): { surface: SurfaceSheet; sheet: HTMLElement; dismiss: ReturnType<typeof vi.fn> } {
  const host = document.createElement("div");
  host.setAttribute("data-phone", "");
  const sheet = document.createElement("section");
  sheet.append(document.createElement("input"));
  host.append(sheet);
  document.body.append(host);
  const dismiss = vi.fn();
  const surface = new SurfaceSheet({
    host,
    sheet: () => sheet,
    dismiss,
    grabLabel: (tall) => (tall ? "Make shorter" : "Make taller"),
    opener: () => null,
    firstControl: (within) => within.querySelector("input")
  });
  return { surface, sheet, dismiss };
}

describe("SurfaceSheet", () => {
  it("toggles tall once per click of the grab button, however many times it was synced", () => {
    const { surface, sheet } = rig();
    surface.sync(true);
    surface.sync(true);
    const grabs = sheet.querySelectorAll<HTMLButtonElement>(":scope > .sheet-grab-btn");
    expect(grabs).toHaveLength(1);
    const grab = grabs[0]!;
    expect(sheet.hasAttribute("data-tall")).toBe(false);
    expect(grab.getAttribute("aria-expanded")).toBe("false");
    grab.click();
    expect(sheet.hasAttribute("data-tall")).toBe(true);
    expect(grab.getAttribute("aria-expanded")).toBe("true");
    expect(grab.getAttribute("aria-label")).toBe("Make shorter");
    surface.sync(true);
    grab.click();
    expect(sheet.hasAttribute("data-tall")).toBe(false);
    expect(grab.getAttribute("aria-expanded")).toBe("false");
    surface.dispose();
  });

  it("stops answering the grab button once disposed", () => {
    const { surface, sheet } = rig();
    surface.sync(true);
    const grab = sheet.querySelector<HTMLButtonElement>(":scope > .sheet-grab-btn")!;
    surface.dispose();
    grab.click();
    expect(sheet.hasAttribute("data-tall")).toBe(false);
    expect(grab.getAttribute("aria-expanded")).toBe("false");
  });
});
