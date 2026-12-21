import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { ComponentNode } from "@argusvane/datum-engine";

import { sampleDefinition, until } from "./helpers.js";
import { hideConstructedSheets } from "./setup/constructed-sheets.js";

/**
 * The phone's sheets answer gestures, and say what they are. jsdom has no touch and no layout: the cases dispatch pointer and touch
 * events with a clock they hold, and read attributes, inline transforms and focus. How it looks
 * and feels under a real finger is the harness's (npm run builder:browser) and a device's.
 */

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.style.overflow = "";
  vi.restoreAllMocks();
  // @ts-expect-error put back what a case stubbed
  delete window.matchMedia;
  Object.defineProperty(window, "innerHeight", { value: 768, configurable: true, writable: true });
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const q = <T extends HTMLElement = HTMLElement>(element: DatumFormBuilderElement, selector: string): T =>
  shell(element).querySelector<T>(selector)!;
const wrap = (element: DatumFormBuilderElement): HTMLElement => q(element, "[data-shell=wrap]");
const canvasEl = (element: DatumFormBuilderElement) =>
  q(element, "datum-builder-canvas") as HTMLElement & { previewing: boolean };
const canvas = (element: DatumFormBuilderElement): ShadowRoot => canvasEl(element).shadowRoot!;
const form = (element: DatumFormBuilderElement): ShadowRoot =>
  canvas(element).querySelector<HTMLElement>("datum-form-renderer[data-preview]")!.shadowRoot!;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const press = (target: HTMLElement, key: string): void => {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
};

function resizeTo(element: DatumFormBuilderElement, width: number, height = 844): void {
  wrap(element).getBoundingClientRect = () =>
    ({ width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect;
  window.dispatchEvent(new Event("resize"));
}

async function mount(
  setup?: (element: DatumFormBuilderElement) => void,
  size: [number, number] = [390, 844]
): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = sampleDefinition();
  setup?.(element);
  document.body.append(element);
  await until(() => (form(element) as ShadowRoot | null)?.querySelector('[data-component-id="fullName"]'));
  await settle();
  resizeTo(element, size[0], size[1]);
  return element;
}

/** The clock the gestures read (performance.now), held by the case. */
function holdClock(): { t: number } {
  const clock = { t: 1000 };
  vi.spyOn(performance, "now").mockImplementation(() => clock.t);
  return clock;
}

/** jsdom has no PointerEvent: a mouse event with the pointer fields the gestures read. */
function pointer(type: string, target: Element, x: number, y: number): void {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    composed: true,
    cancelable: true,
    button: 0
  });
  Object.defineProperties(event, {
    pointerId: { value: 3 },
    isPrimary: { value: true },
    pointerType: { value: "touch" }
  });
  target.dispatchEvent(event);
}

/** A finger down on `target` and dragged `dx`, `dy` over `ms` in four moves. */
function swipe(clock: { t: number }, target: Element, dx: number, dy: number, ms: number): void {
  pointer("pointerdown", target, 200, 500);
  for (let i = 1; i <= 4; i += 1) {
    clock.t += ms / 4;
    pointer("pointermove", target, 200 + (dx * i) / 4, 500 + (dy * i) / 4);
  }
  pointer("pointerup", target, 200 + dx, 500 + dy);
}

function touch(type: string, target: Element, x: number, y: number): Event {
  const event = new Event(type, { bubbles: true, composed: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: type === "touchend" || type === "touchcancel" ? [] : [{ clientX: x, clientY: y }]
  });
  target.dispatchEvent(event);
  return event;
}

describe("the inspector and side sheets' handle", () => {
  it("is a real button with a name from the catalog, and the Close button is the keyboard path", async () => {
    const element = await mount();
    q(element, '[data-strip] [data-panel="outline"]').click();
    const grab = q(element, "[data-sheet-grab]");
    expect(grab.tagName).toBe("BUTTON");
    expect(grab.getAttribute("aria-label")).toBe("Drag to close or tap to expand");
    expect(q(element, "[data-sheet-close]").getAttribute("aria-label")).toBe("Close Outline");
    element.textCatalog = { fr: { "shell.sheet.grab": "Glisser pour fermer ou toucher pour agrandir" } };
    element.textLocale = "fr";
    expect(grab.getAttribute("aria-label")).toBe("Glisser pour fermer ou toucher pour agrandir");
  });

  it("follows a drag down, snaps back under the threshold and dismisses over it", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, '[data-strip] [data-panel="outline"]').click();
    const head = q(element, "[data-sheet-head]");
    const side = q(element, "[data-side]");

    pointer("pointerdown", head, 200, 500);
    clock.t += 200;
    pointer("pointermove", head, 200, 540);
    expect(side.style.transform).toBe("translateY(40px)");
    expect(head.style.transform).toBe("translateY(40px)");
    pointer("pointerup", head, 200, 540);
    expect(side.style.transform).toBe("");
    expect(element.builder!.panel).toBe("outline");

    swipe(clock, head, 0, 200, 800);
    expect(element.builder!.panel).toBeUndefined();
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(side.style.transform).toBe("");
    expect(head.style.transform).toBe("");
  });

  it("dismisses on a fling, and expands on a drag up", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, '[data-strip] [data-panel="outline"]').click();
    const head = q(element, "[data-sheet-head]");
    swipe(clock, head, 0, -60, 400);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    expect(q(element, "[data-sheet-grab]").getAttribute("aria-expanded")).toBe("true");
    swipe(clock, head, 0, 60, 40);
    expect(element.builder!.panel).toBeUndefined();
  });

  it("toggles tall on a tap of the handle and takes no second toggle from the click that follows", async () => {
    const element = await mount();
    holdClock();
    q(element, '[data-strip] [data-panel="outline"]').click();
    const grab = q(element, "[data-sheet-grab]");
    pointer("pointerdown", grab, 200, 500);
    pointer("pointerup", grab, 200, 500);
    grab.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }));
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    // The keyboard's click is the handle's own.
    grab.click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
  });

  it("closes on a swipe down on the body while it is scrolled to the top, and not otherwise", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, '[data-strip] [data-panel="outline"]').click();
    const side = q(element, "[data-side]");
    side.scrollTop = 30;
    touch("touchstart", side, 200, 500);
    clock.t += 50;
    expect(touch("touchmove", side, 200, 700).defaultPrevented).toBe(false);
    touch("touchend", side, 200, 700);
    expect(element.builder!.panel).toBe("outline");
    side.scrollTop = 0;
    touch("touchstart", side, 200, 500);
    clock.t += 50;
    expect(touch("touchmove", side, 200, 700).defaultPrevented).toBe(true);
    touch("touchend", side, 200, 700);
    expect(element.builder!.panel).toBeUndefined();
  });

  it("asks about unapplied edits as its Close button does: a refused dismissal snaps back", async () => {
    const element = await mount();
    const clock = holdClock();
    const controller = element.builder!.activeController;
    controller.select("fullName");
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    controller.setProperty("fullName", "label", "Drafted but not applied");
    const leave = vi.spyOn(controller, "requestLeave").mockImplementation(() => false);
    swipe(clock, q(element, "[data-sheet-head]"), 0, 250, 900);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(wrap(element).dataset.sheet).toBe("props");
    const props = q(element, "datum-builder-properties");
    expect(props.style.transform).toBe("");
  });

  it("takes the gestures off with the sheet and the touch-action with them", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, '[data-strip] [data-panel="outline"]').click();
    q(element, "[data-sheet-close]").click();
    // No sheet up: a drag on the (hidden) handle row does nothing.
    const head = q(element, "[data-sheet-head]");
    swipe(clock, head, 0, 300, 100);
    expect(element.builder!.panel).toBeUndefined();
    expect(q(element, "[data-side]").style.transform).toBe("");
  });
});

describe("More, the menu drawer and the results sheet", () => {
  it("dismisses More from its head, and from its list when that is scrolled to the top", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, "[data-bottom-more]").click();
    expect(wrap(element).dataset.sheet).toBe("more");
    const sheet = q(element, "[data-more-sheet]");
    const head = sheet.querySelector<HTMLElement>(".more-head")!;
    swipe(clock, head, 0, 40, 400);
    expect(wrap(element).dataset.sheet).toBe("more");
    expect(sheet.style.transform).toBe("");
    swipe(clock, head, 0, 220, 900);
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(sheet.hidden).toBe(true);

    q(element, "[data-bottom-more]").click();
    const row = shell(element).querySelector<HTMLElement>("[data-more-go]")!;
    touch("touchstart", row, 200, 500);
    clock.t += 50;
    touch("touchmove", row, 200, 740);
    touch("touchend", row, 200, 740);
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  it("dismisses the menu drawer on a swipe toward its edge, and returns focus to the Menu button", async () => {
    const element = await mount();
    const clock = holdClock();
    const menu = q(element, "[data-menu-open]");
    menu.focus();
    menu.click();
    const drawer = q(element, "[data-menu-drawer]");
    pointer("pointerdown", drawer, 250, 400);
    clock.t += 400;
    pointer("pointermove", drawer, 190, 402);
    expect(drawer.style.transform).toBe("translateX(-60px)");
    pointer("pointerup", drawer, 190, 402);
    expect(drawer.hidden).toBe(false);
    expect(drawer.style.transform).toBe("");
    swipe(clock, drawer, -200, 4, 800);
    expect(drawer.hidden).toBe(true);
    expect(shell(element).activeElement).toBe(menu);
  });

  it("takes the menu drawer's horizontal pans from every part of it: pan-y on the drawer and its body", async () => {
    // The rules are read back as <style> text: roots that take no constructed sheets.
    onTestFinished(hideConstructedSheets());
    const element = await mount();
    const clock = holdClock();
    q(element, "[data-menu-open]").click();
    const drawer = q(element, "[data-menu-drawer]");
    const css = [...shell(element).querySelectorAll("style")].map((style) => style.textContent).join("\n");
    expect(css).toMatch(/\.menu-drawer, [^{]*\.menu-drawer \* \{ touch-action: pan-y/);
    // A swipe toward the edge that starts on a menu row closes the drawer, and the row hears no click.
    const row = drawer.querySelector<HTMLElement>(".menu-row")!;
    const clicked = vi.fn();
    row.addEventListener("click", clicked);
    swipe(clock, row, -200, 6, 800);
    expect(drawer.hidden).toBe(true);
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }));
    expect(clicked).not.toHaveBeenCalled();
  });

  it("lets a mostly vertical move on the menu body scroll it instead of closing the drawer", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, "[data-menu-open]").click();
    const drawer = q(element, "[data-menu-drawer]");
    const row = drawer.querySelector<HTMLElement>(".menu-row")!;
    swipe(clock, row, -40, 120, 400);
    expect(drawer.hidden).toBe(false);
    expect(drawer.style.transform).toBe("");
  });

  it("draws the results grabber as a real button with the catalog label, and a tap toggles tall without closing", async () => {
    const element = await mount();
    holdClock();
    q(element, "[data-try-it]").click();
    q(element, "[data-bottom-results]").click();
    const panel = canvas(element).querySelector<HTMLElement>("[data-try-panel]")!;
    const grab = panel.querySelector<HTMLButtonElement>("button[data-try-grab]")!;
    expect(grab).not.toBeNull();
    expect(grab.type).toBe("button");
    expect(grab.getAttribute("aria-label")).toBe("Drag to close or tap to expand");
    expect(grab.getAttribute("aria-expanded")).toBe("false");
    pointer("pointerdown", grab, 200, 500);
    pointer("pointerup", grab, 200, 500);
    expect(canvasEl(element).hasAttribute("data-results-tall")).toBe(true);
    expect(grab.getAttribute("aria-expanded")).toBe("true");
    expect(grab.getAttribute("aria-label")).toBe("Drag to close or tap to shrink");
    expect(wrap(element).dataset.sheet).toBe("results");
    // The keyboard's click shrinks it again.
    grab.click();
    expect(canvasEl(element).hasAttribute("data-results-tall")).toBe(false);
    expect(grab.getAttribute("aria-expanded")).toBe("false");
    expect(wrap(element).dataset.sheet).toBe("results");
  });

  it("dismisses the results sheet on a swipe down from the grabber", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, "[data-try-it]").click();
    q(element, "[data-bottom-results]").click();
    const grab = canvas(element).querySelector<HTMLElement>("[data-try-grab]")!;
    swipe(clock, grab, 0, 300, 300);
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  it("makes the results sheet a dialog, moves focus in, and gives it back on Escape", async () => {
    const element = await mount();
    q(element, "[data-try-it]").click();
    const results = q(element, "[data-bottom-results]");
    results.focus();
    results.click();
    expect(wrap(element).dataset.sheet).toBe("results");
    const panel = canvas(element).querySelector<HTMLElement>("[data-try-panel]")!;
    const title = panel.querySelector<HTMLElement>("[data-try-sheet-title]")!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.getAttribute("aria-labelledby")).toBe(title.id);
    expect(title.id).not.toBe("");
    expect(canvas(element).activeElement).toBe(title);
    expect(q(element, "[data-shell=bar]").hasAttribute("inert")).toBe(true);

    press(title, "Escape");
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(canvasEl(element).hasAttribute("data-results-open")).toBe(false);
    expect(panel.hasAttribute("role")).toBe(false);
    expect(shell(element).activeElement).toBe(results);
  });

  it("names the Try panel Preview, not Try it, once Try it is left out and the sheet has closed", async () => {
    const element = await mount();
    q(element, "[data-try-it]").click();
    q(element, "[data-bottom-results]").click();
    const panel = canvas(element).querySelector<HTMLElement>("[data-try-panel]")!;
    expect(panel.getAttribute("aria-label")).toBe("Try it results");
    element.builder!.setAttribute("features", "logic");
    press(panel.querySelector<HTMLElement>("[data-try-sheet-title]")!, "Escape");
    expect(panel.hasAttribute("role")).toBe(false);
    expect(panel.getAttribute("aria-label")).toBe("Preview");
  });

  it("closes the results sheet on a tap of its scrim, but not on a tap inside the sheet", async () => {
    const element = await mount();
    q(element, "[data-try-it]").click();
    q(element, "[data-bottom-results]").click();
    const panel = canvas(element).querySelector<HTMLElement>("[data-try-panel]")!;
    panel.querySelector<HTMLElement>("[data-try-sheet-title]")!.click();
    expect(wrap(element).dataset.sheet).toBe("results");
    canvas(element).querySelector<HTMLElement>(".panel--canvas")!.click();
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  it("dismisses the results sheet on a swipe down from its head or its top, and keeps its scroll below that", async () => {
    const element = await mount();
    const clock = holdClock();
    q(element, "[data-try-it]").click();
    q(element, "[data-bottom-results]").click();
    const panel = canvas(element).querySelector<HTMLElement>("[data-try-panel]")!;
    const title = panel.querySelector<HTMLElement>("[data-try-sheet-title]")!;
    panel.scrollTop = 60;
    touch("touchstart", title, 200, 400);
    clock.t += 100;
    expect(touch("touchmove", title, 200, 440).defaultPrevented).toBe(true);
    expect(panel.style.transform).toBe("translateY(40px)");
    touch("touchend", title, 200, 440);
    expect(wrap(element).dataset.sheet).toBe("results");
    expect(panel.style.transform).toBe("");

    touch("touchstart", panel, 200, 400);
    expect(touch("touchmove", panel, 200, 700).defaultPrevented).toBe(false);
    touch("touchend", panel, 200, 700);
    expect(wrap(element).dataset.sheet).toBe("results");

    panel.scrollTop = 0;
    touch("touchstart", panel, 200, 400);
    clock.t += 50;
    touch("touchmove", panel, 200, 700);
    touch("touchend", panel, 200, 700);
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });
});

describe("the small phone, the landscape phone and the tier change", () => {
  it("opens the inspector's sheets tall at 320x568, and lets the handle shrink them", async () => {
    const element = await mount(undefined, [320, 568]);
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    const grab = q(element, "[data-sheet-grab]");
    expect(grab.getAttribute("aria-label")).toBe("Drag to close or tap to shrink");
    grab.click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    q(element, "[data-sheet-close]").click();
    // Remembered for the page, as the author's choice.
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
  });

  it("keeps the 70% default at 390x844 and at 360x640", async () => {
    const element = await mount();
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    resizeTo(element, 360, 640);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    resizeTo(element, 320, 568);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    resizeTo(element, 390, 844);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
  });

  it("keeps the phone layout for a short viewport with a coarse pointer, at a width over 768", async () => {
    const element = await mount();
    Object.defineProperty(window, "innerHeight", { value: 390, configurable: true, writable: true });
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)"
    })) as unknown as typeof window.matchMedia;
    resizeTo(element, 844, 390);
    expect(element.builder!.phoneLayout).toBe(true);
    expect(element.builder!.narrowLayout).toBe(true);
    expect(wrap(element).hasAttribute("data-phone")).toBe(true);
    // The sheet is tall by default there: the screen is short.
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);

    // The same size with a mouse is a small desktop window, not a phone.
    window.matchMedia = ((query: string) => ({
      matches: query !== "(pointer: coarse)"
    })) as unknown as typeof window.matchMedia;
    resizeTo(element, 845, 390);
    expect(element.builder!.phoneLayout).toBe(false);
    // A tall window with a coarse pointer (a tablet) is not a phone either.
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)"
    })) as unknown as typeof window.matchMedia;
    Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true, writable: true });
    resizeTo(element, 845, 1000);
    expect(element.builder!.phoneLayout).toBe(false);
  });

  it("puts a sheet away with the tier and returns focus to something the shell still draws", async () => {
    const element = await mount();
    const more = q(element, "[data-bottom-more]");
    more.focus();
    more.click();
    expect(wrap(element).dataset.sheet).toBe("more");
    resizeTo(element, 1000);
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(shell(element).querySelectorAll("[inert]").length).toBe(0);
    // More is gone with the phone: focus is not left on it, nor on the page.
    const active = shell(element).activeElement;
    expect(active).not.toBeNull();
    expect(active).not.toBe(more);
    expect(shell(element).contains(active)).toBe(true);
  });

  it("returns focus to the Menu button when the drawer closes with the tier and the button is still drawn", async () => {
    const element = await mount();
    const menu = q(element, "[data-menu-open]");
    menu.focus();
    menu.click();
    expect(q(element, "[data-menu-drawer]").hidden).toBe(false);
    resizeTo(element, 700, 844);
    expect(q(element, "[data-menu-drawer]").hidden).toBe(false);
    resizeTo(element, 1000);
    expect(q(element, "[data-menu-drawer]").hidden).toBe(true);
    expect(shell(element).activeElement).not.toBeNull();
  });
});

describe("the page does not scroll under a sheet", () => {
  it("locks the window's scroll under a phone sheet in the contained layout, and gives it back", async () => {
    const element = await mount((el) => {
      el.layout = "contained";
    });
    document.documentElement.style.overflow = "auto";
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(document.documentElement.style.overflow).toBe("hidden");
    q(element, "[data-sheet-close]").click();
    expect(document.documentElement.style.overflow).toBe("auto");
    q(element, "[data-menu-open]").click();
    expect(document.documentElement.style.overflow).toBe("hidden");
    resizeTo(element, 1000);
    expect(document.documentElement.style.overflow).toBe("auto");
  });

  it("leaves the window alone in the page layout, and lets go when the builder leaves the page", async () => {
    const page = await mount();
    q(page, '[data-strip] [data-panel="outline"]').click();
    expect(document.documentElement.style.overflow).toBe("");
    page.remove();

    const element = await mount((el) => {
      el.layout = "contained";
    });
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(document.documentElement.style.overflow).toBe("hidden");
    element.remove();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("keeps full window's own lock when a sheet comes and goes", async () => {
    const element = await mount((el) => {
      el.layout = "contained";
    });
    element.builder!.fullWindow = true;
    expect(document.documentElement.style.overflow).toBe("hidden");
    q(element, '[data-strip] [data-panel="outline"]').click();
    q(element, "[data-sheet-close]").click();
    expect(document.documentElement.style.overflow).toBe("hidden");
    element.builder!.fullWindow = false;
    expect(document.documentElement.style.overflow).toBe("");
  });
});

describe("Escape in a panel on a phone's sheet", () => {
  /** One keystroke's worth of text in a box, as the browser reports it. */
  const typeIn = (input: HTMLInputElement, text: string): void => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };

  it("asks before it discards the properties sheet's unapplied change, the sheet up throughout; the Escape after Discard closes it", async () => {
    const element = await mount();
    const controller = element.builder!.activeController;
    controller.select("fullName");
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    const props = q(element, "datum-builder-properties").shadowRoot!;
    const label = (): HTMLInputElement => props.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    const asked = (): HTMLDialogElement | null => props.querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
    typeIn(label(), "Drafted but not applied");
    expect(controller.hasPendingChanges("fullName")).toBe(true);
    press(label(), "Escape");
    expect(asked()).not.toBeNull();
    expect(controller.hasPendingChanges("fullName")).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("props");
    // Escape on the question is Keep editing; the sheet stays.
    press(asked()!.querySelector<HTMLElement>("[data-discard-keep]")!, "Escape");
    expect(asked()).toBeNull();
    expect(controller.hasPendingChanges("fullName")).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("props");
    expect(props.activeElement).toBe(label());
    press(label(), "Escape");
    asked()!.querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(controller.hasPendingChanges("fullName")).toBe(false);
    expect(wrap(element).dataset.sheet).toBe("props");
    expect(props.activeElement).toBe(label());
    // Nothing left to discard: the sheet goes.
    press(label(), "Escape");
    expect(asked()).toBeNull();
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  /** The Header & footer panel on its sheet, over a header with a line of text. */
  async function chromeSheet(): Promise<{ element: DatumFormBuilderElement; box: () => HTMLInputElement }> {
    const element = await mount((el) => {
      const definition = sampleDefinition();
      definition.root.configuration = {
        ...(definition.root.configuration as Record<string, unknown>),
        chrome: { header: [{ id: "welcome", type: "text", text: "Welcome" }] }
      };
      el.definition = definition;
    });
    q(element, '[data-strip] [data-panel="chrome"]').click();
    expect(element.builder!.panel).toBe("chrome");
    expect(wrap(element).dataset.sheet).toBe("side");
    const chrome = q(element, "datum-builder-chrome-panel");
    const box = (): HTMLInputElement =>
      chrome.shadowRoot!.querySelector<HTMLInputElement>(
        '[data-chrome-region="header"] [data-chrome-row="0"][data-chrome-field="text"]'
      )!;
    await until(() => (chrome.shadowRoot as ShadowRoot | null)?.querySelector('[data-chrome-field="text"]'));
    return { element, box };
  }

  /** The properties sheet over Full name, a change typed into its Label. */
  async function draftedSheet(): Promise<{
    element: DatumFormBuilderElement;
    props: ShadowRoot;
    asked: () => HTMLDialogElement | null;
  }> {
    const element = await mount();
    element.builder!.activeController.select("fullName");
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    const props = q(element, "datum-builder-properties").shadowRoot!;
    typeIn(props.querySelector<HTMLInputElement>('input[data-prop="label"]')!, "Drafted but not applied");
    return {
      element,
      props,
      asked: () => props.querySelector<HTMLDialogElement>("dialog[data-discard-prompt]")
    };
  }

  it("asks the same question on a section heading as in a box, and the sheet stays up", async () => {
    const { element, props, asked } = await draftedSheet();
    const heading = props.querySelector<HTMLElement>(".inspector-body details > summary")!;
    heading.focus();
    press(heading, "Escape");
    expect(asked()).not.toBeNull();
    expect(element.builder!.activeController.hasPendingChanges("fullName")).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("props");
    asked()!.querySelector<HTMLButtonElement>("[data-discard-keep]")!.click();
    expect(asked()).toBeNull();
    expect(wrap(element).dataset.sheet).toBe("props");
  });

  it("asks the same question in the empty filter box, and with text there clears it first", async () => {
    const { element, props, asked } = await draftedSheet();
    const filter = (): HTMLInputElement => props.querySelector<HTMLInputElement>("[data-property-filter]")!;
    typeIn(filter(), "label");
    press(filter(), "Escape");
    expect(filter().value).toBe("");
    expect(asked()).toBeNull();
    expect(wrap(element).dataset.sheet).toBe("props");
    press(filter(), "Escape");
    expect(asked()).not.toBeNull();
    expect(element.builder!.activeController.hasPendingChanges("fullName")).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("props");
  });

  it("closes the sheet from a section heading and the empty filter box when nothing is unapplied", async () => {
    const element = await mount();
    element.builder!.activeController.select("fullName");
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    const props = q(element, "datum-builder-properties").shadowRoot!;
    const heading = props.querySelector<HTMLElement>(".inspector-body details > summary")!;
    heading.focus();
    press(heading, "Escape");
    expect(props.querySelector("dialog[data-discard-prompt]")).toBeNull();
    expect(wrap(element).dataset.sheet).toBeUndefined();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    const filter = props.querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.focus();
    press(filter, "Escape");
    expect(props.querySelector("dialog[data-discard-prompt]")).toBeNull();
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  it("closes the Header & footer sheet on Escape when nothing is unapplied", async () => {
    const { element, box } = await chromeSheet();
    box().focus();
    press(box(), "Escape");
    expect(element.builder!.panel).toBeUndefined();
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });

  it("asks before it discards the Header & footer panel's unapplied change, the sheet up throughout; the Escape after Discard closes it", async () => {
    const { element, box } = await chromeSheet();
    const controller = element.builder!.activeController;
    const chrome = q(element, "datum-builder-chrome-panel").shadowRoot!;
    const asked = (): HTMLDialogElement | null =>
      chrome.querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
    typeIn(box(), "Hello");
    expect(controller.hasPendingChanges("root")).toBe(true);
    press(box(), "Escape");
    expect(asked()).not.toBeNull();
    expect(controller.hasPendingChanges("root")).toBe(true);
    expect(element.builder!.panel).toBe("chrome");
    expect(wrap(element).dataset.sheet).toBe("side");
    // Escape on the question is Keep editing; the sheet stays.
    press(asked()!.querySelector<HTMLElement>("[data-discard-keep]")!, "Escape");
    expect(asked()).toBeNull();
    expect(controller.hasPendingChanges("root")).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("side");
    expect(chrome.activeElement).toBe(box());
    press(box(), "Escape");
    asked()!.querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(controller.hasPendingChanges("root")).toBe(false);
    expect(element.builder!.panel).toBe("chrome");
    expect(wrap(element).dataset.sheet).toBe("side");
    expect(chrome.activeElement).toBe(box());
    // Nothing left to discard: the sheet goes.
    press(box(), "Escape");
    expect(asked()).toBeNull();
    expect(element.builder!.panel).toBeUndefined();
    expect(wrap(element).dataset.sheet).toBeUndefined();
  });
});

describe("the settings sheet's footer and Delete on a phone", () => {
  /** One keystroke's worth of text in a box, as the browser reports it. */
  const typeIn = (input: HTMLInputElement, text: string): void => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };
  const propsEl = (element: DatumFormBuilderElement): HTMLElement => q(element, "datum-builder-properties");
  const props = (element: DatumFormBuilderElement): ShadowRoot => propsEl(element).shadowRoot!;
  const footer = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>(".inspector-footer")!;
  /** What the footer shows, in order: its words and buttons, nothing when it is put away. */
  const footerParts = (root: ShadowRoot): string[] =>
    footer(root).hidden
      ? []
      : [...footer(root).querySelectorAll<HTMLElement>("[data-not-applied], button")].map((part) =>
          part.textContent!.trim()
        );
  const more = (root: ShadowRoot): HTMLButtonElement | null =>
    root.querySelector<HTMLButtonElement>("[data-inspector-more]");
  const menu = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>("[data-inspector-menu]")!;
  /** The menu's children as a reader meets them: each item's words, a separator as "—". */
  const menuParts = (root: ShadowRoot): string[] =>
    [...menu(root).children].map((child) =>
      child.getAttribute("role") === "separator" ? "—" : child.textContent!.trim()
    );
  const menuDelete = (root: ShadowRoot): HTMLButtonElement | null =>
    root.querySelector<HTMLButtonElement>("[data-inspector-menu] [data-inspector-delete]");
  const keyOn = (root: ShadowRoot, key: string): KeyboardEvent => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
    root.activeElement!.dispatchEvent(event);
    return event;
  };

  /** The properties sheet over `id`, opened from the selection bar's Edit. */
  async function openSheet(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
    element.builder!.activeController.select(id);
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    await until(() => props(element).querySelector('input[data-prop="label"]'));
    return props(element);
  }

  it("shows nothing while nothing waits; one keystroke brings Not applied, Discard and Apply without a repaint, and Discard puts it away", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    expect(footer(root)).not.toBeNull();
    expect(footer(root).hidden).toBe(true);
    expect(footer(root).children).toHaveLength(0);
    const label = root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    const body = root.querySelector(".inspector-body")!;
    typeIn(label, "Full legal name");
    // The same box and body, the box still focused: nothing was painted.
    expect(root.querySelector('input[data-prop="label"]')).toBe(label);
    expect(root.querySelector(".inspector-body")).toBe(body);
    expect(root.activeElement).toBe(label);
    expect(footerParts(root)).toEqual(["Not applied", "Discard", "Apply"]);
    expect(footer(root).querySelectorAll(".inspector-footer-row")).toHaveLength(1);
    expect(footer(root).querySelector("[data-inspector-delete]")).toBeNull();
    footer(root).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(element.builder!.activeController.hasPendingChanges("fullName")).toBe(false);
    expect(footer(root).hidden).toBe(true);
    expect(footer(root).children).toHaveLength(0);
    // And again, from the empty footer the Discard left.
    typeIn(root.querySelector<HTMLInputElement>('input[data-prop="label"]')!, "Full legal name");
    expect(footerParts(root)).toEqual(["Not applied", "Discard", "Apply"]);
  });

  it("keeps the box typed in whole in view when the first keystroke brings the footer up, and not after", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    const label = root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    const scrolled = vi.fn();
    label.scrollIntoView = scrolled;
    typeIn(label, "Full legal name");
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
    // The footer is already up: the next keystroke leaves the scroll alone.
    typeIn(label, "Full legal names");
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("puts the footer away after Escape's Discard and after Apply", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    const label = (): HTMLInputElement => root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    typeIn(label(), "Full legal name");
    press(label(), "Escape");
    root.querySelector<HTMLButtonElement>("dialog[data-discard-prompt] [data-discard-confirm]")!.click();
    expect(footer(root).hidden).toBe(true);
    typeIn(label(), "Full legal name");
    expect(footer(root).hidden).toBe(false);
    footer(root).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    expect(element.builder!.activeController.hasPendingChanges("fullName")).toBe(false);
    expect(footer(root).hidden).toBe(true);
    expect(wrap(element).dataset.sheet).toBe("props");
  });

  it("shows a problem with nothing to apply, the buttons greyed under it", async () => {
    const element = await mount((el) => {
      const definition = sampleDefinition();
      const field = definition.root.children!.content!.find((node) => node.id === "fullName")!;
      field.configuration = { ...(field.configuration as Record<string, unknown>), minLength: 10, maxLength: 5 };
      el.definition = definition;
    });
    const root = await openSheet(element, "fullName");
    expect(footer(root).hidden).toBe(false);
    expect(footer(root).querySelector("[data-inspector-problems]")).not.toBeNull();
    expect(footer(root).querySelector<HTMLButtonElement>("[data-inspector-save]")!.disabled).toBe(true);
    expect(footer(root).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.disabled).toBe(true);
    expect(footer(root).querySelector("[data-not-applied]")).toBeNull();
  });

  it("puts Delete last in the ⋯ menu, after a separator, and asks there as the footer's Delete does", async () => {
    const element = await mount();
    const root = await openSheet(element, "subscribe");
    expect(root.querySelector(".inspector-footer [data-inspector-delete]")).toBeNull();
    expect(menuParts(root)).toEqual(["Edit JSON", "Show all help", "—", "Delete"]);
    expect(menuDelete(root)!.getAttribute("role")).toBe("menuitem");
    // The separator is a hairline, never a stop: not a button, and out of the Tab order.
    const separator = menu(root).querySelector<HTMLElement>('[role="separator"]')!;
    expect(separator.matches("button, [tabindex]")).toBe(false);
    expect(separator.tabIndex).toBe(-1);
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
    menuDelete(root)!.click();
    expect(menu(root).hidden).toBe(true);
    const dialog = root.querySelector<HTMLElement>("dialog[data-delete-prompt]")!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Subscribe");
    expect(wrap(element).dataset.sheet).toBe("props");
    dialog.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.click();
    expect(root.querySelector("dialog[data-delete-prompt]")).toBeNull();
    expect(
      element.builder!.activeController.snapshot().children!.content!.some((node) => node.id === "subscribe")
    ).toBe(true);
    more(root)!.click();
    menuDelete(root)!.click();
    root.querySelector<HTMLButtonElement>("dialog[data-delete-prompt] [data-confirm-delete]")!.click();
    expect(
      element.builder!.activeController.snapshot().children!.content!.some((node) => node.id === "subscribe")
    ).toBe(false);
  });

  it("walks to Delete with the menu's keys, over the separator, and Enter on it asks", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    const json = (): HTMLElement => menu(root).querySelector<HTMLElement>('[data-inspector-tab="json"]')!;
    const allHelp = (): HTMLElement => menu(root).querySelector<HTMLElement>("[data-inspector-all-help]")!;
    more(root)!.focus();
    // Up on the ⋯ opens the menu at its last item: Delete.
    expect(keyOn(root, "ArrowUp").defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(menuDelete(root));
    for (const [key, at] of [
      ["ArrowDown", json],
      ["ArrowUp", menuDelete],
      ["ArrowUp", allHelp],
      ["ArrowDown", menuDelete],
      ["Home", json],
      ["End", menuDelete]
    ] as const) {
      expect(keyOn(root, key).defaultPrevented, key).toBe(true);
      expect(root.activeElement, key).toBe(at(root));
    }
    // Enter on a button is the button's: no Apply, no discard question, the click the browser makes of it.
    const enter = keyOn(root, "Enter");
    expect(enter.defaultPrevented).toBe(false);
    menuDelete(root)!.click();
    expect(root.querySelector("dialog[data-delete-prompt]")).not.toBeNull();
    // Escape on the question puts it away, as from the footer.
    keyOn(root, "Escape");
    expect(root.querySelector("dialog[data-delete-prompt]")).toBeNull();
    // Tab and Escape close the menu as before.
    more(root)!.click();
    keyOn(root, "End");
    expect(keyOn(root, "Tab").defaultPrevented).toBe(false);
    expect(menu(root).hidden).toBe(true);
    more(root)!.click();
    keyOn(root, "End");
    keyOn(root, "Escape");
    expect(menu(root).hidden).toBe(true);
    expect(root.activeElement).toBe(more(root));
  });

  it("draws the ⋯ for Delete alone, with no separator, when nothing else is in the menu", async () => {
    // A grid has too few settings to offer Show all help, and the host leaves the JSON view out.
    const element = await mount((el) => {
      el.setAttribute("features", "minimal");
      const definition = sampleDefinition();
      definition.root.children!.content!.push({
        id: "row",
        type: "grid",
        configuration: {},
        children: { content: [] }
      } as ComponentNode);
      el.definition = definition;
    });
    const root = await openSheet(element, "row");
    expect(menuParts(root)).toEqual(["Delete"]);
    more(root)!.click();
    expect(root.activeElement).toBe(menuDelete(root));
  });

  it("offers no Delete where a mode's action stands in for it, nor in the Form panel", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    expect(menuDelete(root)).not.toBeNull();
    (propsEl(element) as HTMLElement & { modeActions: unknown }).modeActions = [
      { id: "take-off", label: "Take it off this step", deleteLabel: "Take off this step", run: () => undefined }
    ];
    expect(menuDelete(root)).toBeNull();
    expect(menuParts(root)).toEqual(["Edit JSON", "Show all help"]);
    expect(root.querySelector("[data-inspector-delete]")).toBeNull();
    expect(root.querySelector("[data-inspector-mode-action]")).not.toBeNull();

    q(element, "[data-sheet-close]").click();
    q(element, '[data-strip] [data-panel="form"]').click();
    const formPanel = q(element, "datum-builder-form-panel").shadowRoot!;
    await until(() => formPanel.querySelector(".inspector-footer"));
    expect(formPanel.querySelector("[data-inspector-delete]")).toBeNull();
    expect(formPanel.querySelector("[data-inspector-menu] [role=separator]")).toBeNull();
    expect(footer(formPanel).hidden).toBe(true);
  });

  it("moves Delete back to the footer when the shell widens, and into the menu again on a phone", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    expect(menuDelete(root)).not.toBeNull();
    resizeTo(element, 1280, 800);
    element.builder!.activeController.select("fullName");
    await until(() => root.querySelector(".inspector-footer [data-inspector-delete]"));
    expect(menuDelete(root)).toBeNull();
    expect(root.querySelector("[data-inspector-menu] [role=separator]")).toBeNull();
    expect(footer(root).hidden).toBe(false);
    // The phone puts every sheet away; the next one opened has Delete in its menu.
    resizeTo(element, 390);
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    await until(() => menuDelete(root));
    expect(root.querySelector(".inspector-footer [data-inspector-delete]")).toBeNull();
  });
});

describe("the inspector's footer on a computer", () => {
  const typeIn = (input: HTMLInputElement, text: string): void => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };

  it("puts Not applied on its own line above Delete, Discard and Apply", async () => {
    const element = await mount(undefined, [1280, 800]);
    element.builder!.activeController.select("fullName");
    const props = q(element, "datum-builder-properties").shadowRoot!;
    await until(() => props.querySelector(".inspector-footer [data-inspector-delete]"));
    typeIn(props.querySelector<HTMLInputElement>('input[data-prop="label"]')!, "Full legal name");
    const flag = props.querySelector<HTMLElement>("[data-not-applied]")!;
    expect(flag).not.toBeNull();
    expect(flag.closest(".inspector-footer-row")).toBeNull();
    expect(flag.parentElement!.classList.contains("inspector-footer")).toBe(true);
    const row = props.querySelector<HTMLElement>(".inspector-footer-row")!;
    expect([...row.querySelectorAll("button")].map((button) => button.textContent!.trim())).toEqual([
      "Discard",
      "Apply",
      "Delete"
    ]);
  });

  it("keeps Not applied beside Discard and Apply in the Form panel, which has no Delete", async () => {
    const element = await mount(undefined, [1280, 800]);
    q(element, '[data-strip] [data-panel="form"]').click();
    const panel = q(element, "datum-builder-form-panel").shadowRoot!;
    await until(() => panel.querySelector('input[data-prop="title"]'));
    typeIn(panel.querySelector<HTMLInputElement>('input[data-prop="title"]')!, "Another title");
    const flag = panel.querySelector<HTMLElement>("[data-not-applied]")!;
    expect(flag.closest(".inspector-footer-row")).not.toBeNull();
    expect(panel.querySelector("[data-inspector-delete]")).toBeNull();
  });
});

describe("the settings sheet's handle row names what it holds", () => {
  const typeIn = (input: HTMLInputElement, text: string): void => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };
  const propsEl = (element: DatumFormBuilderElement): HTMLElement => q(element, "datum-builder-properties");
  const props = (element: DatumFormBuilderElement): ShadowRoot => propsEl(element).shadowRoot!;
  const head = (element: DatumFormBuilderElement): HTMLElement => q(element, "[data-sheet-head]");
  const title = (element: DatumFormBuilderElement): HTMLElement => q(element, "[data-sheet-title]");
  /** The row's words as drawn: the name, then the type when there is one. */
  const titleParts = (element: DatumFormBuilderElement): string[] =>
    [...title(element).children]
      .filter((part) => !(part as HTMLElement).hidden)
      .map((part) => part.textContent!.trim())
      .filter(Boolean);
  /** The dialog's name as a reader is given it: the text of the elements it is labelled by, in order. */
  const dialogName = (element: DatumFormBuilderElement): string =>
    (propsEl(element).getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => shell(element).getElementById(id)?.textContent.replace(/\s+/g, " ").trim() ?? "")
      .join(" ");

  async function openSheet(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
    element.builder!.activeController.select(id);
    await settle();
    canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
    expect(wrap(element).dataset.sheet).toBe("props");
    await until(() => props(element).querySelector('input[data-prop="label"]'));
    return props(element);
  }

  it("shows the component's name and type beside Close, keeps the grab first, and names the dialog by it", async () => {
    const element = await mount();
    await openSheet(element, "fullName");
    expect(title(element).hidden).toBe(false);
    expect(titleParts(element)).toEqual(["Full name", "Text"]);
    const parts = [...head(element).children] as HTMLElement[];
    expect(parts[0]!.hasAttribute("data-sheet-grab")).toBe(true);
    expect(parts[0]!.tagName).toBe("BUTTON");
    expect(parts.at(-1)!.hasAttribute("data-sheet-close")).toBe(true);
    const dialog = propsEl(element);
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.hasAttribute("aria-label")).toBe(false);
    expect(dialog.getAttribute("aria-labelledby")).toBe("sheet-title-name sheet-title-type");
    expect(shell(element).getElementById("sheet-title-name")!.closest("[data-sheet-title]")).toBe(title(element));
    expect(dialogName(element)).toBe("Full name Text");
    // The grab and Close keep their own names.
    expect(q(element, "[data-sheet-grab]").getAttribute("aria-label")).toBe("Drag to close or tap to expand");
    expect(q(element, "[data-sheet-close]").getAttribute("aria-label")).toBe("Close settings");
  });

  it("leaves the name out of the panel's own head there, and keeps the ⋯ on the filter's row", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    const top = root.querySelector<HTMLElement>(".inspector-top")!;
    expect(top.textContent).not.toContain("Full name");
    expect(root.querySelector("[data-inspector-title] strong")).toBeNull();
    const box = root.querySelector<HTMLElement>(".inspector-find-box")!;
    const controls = [...box.querySelectorAll<HTMLElement>("input, button:not([role^=menuitem])")];
    expect(controls.map((control) => Object.keys(control.dataset)[0])).toEqual([
      "propertyFilter",
      "inspectorSetOnly",
      "inspectorMore"
    ]);
    // The ⋯ keeps its menu and its keys: Down opens it on the first item, Escape closes it back on the ⋯.
    const more = root.querySelector<HTMLButtonElement>("[data-inspector-more]")!;
    more.focus();
    press(more, "ArrowDown");
    const menu = root.querySelector<HTMLElement>("[data-inspector-menu]")!;
    expect(menu.hidden).toBe(false);
    expect(root.activeElement?.getAttribute("role")).toBe("menuitem");
    press(root.activeElement as HTMLElement, "Escape");
    expect(menu.hidden).toBe(true);
    expect(root.activeElement).toBe(root.querySelector("[data-inspector-more]"));
  });

  it("keeps a ⋯ that has no filter row to join in a row of its own, still without the name", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    root.querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    root.querySelector<HTMLButtonElement>('[data-inspector-menu] [data-inspector-tab="json"]')!.click();
    await until(() => root.querySelector("[data-json-view]"));
    expect(root.querySelector(".inspector-filter")).toBeNull();
    const more = root.querySelector<HTMLElement>("[data-inspector-more]")!;
    expect(more.closest(".inspector-title")).not.toBeNull();
    expect(root.querySelector<HTMLElement>(".inspector-top")!.textContent).not.toContain("Full name");
    expect(titleParts(element)).toEqual(["Full name", "Text"]);
  });

  it("follows a rename typed in Label without a repaint, and goes back with Discard, Escape's Discard and Undo", async () => {
    const element = await mount();
    const root = await openSheet(element, "fullName");
    const controller = element.builder!.activeController;
    const label = (): HTMLInputElement => root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    const box = label();
    typeIn(box, "Full legal name");
    expect(label()).toBe(box);
    expect(root.activeElement).toBe(box);
    expect(titleParts(element)).toEqual(["Full legal name", "Text"]);
    expect(dialogName(element)).toBe("Full legal name Text");
    root.querySelector<HTMLButtonElement>(".inspector-footer [data-inspector-cancel]")!.click();
    expect(titleParts(element)).toEqual(["Full name", "Text"]);
    // The same name typed again after the paint that put it back: the row follows it again.
    typeIn(label(), "Full legal name");
    expect(titleParts(element)).toEqual(["Full legal name", "Text"]);
    press(label(), "Escape");
    root.querySelector<HTMLButtonElement>("dialog[data-discard-prompt] [data-discard-confirm]")!.click();
    expect(titleParts(element)).toEqual(["Full name", "Text"]);
    typeIn(label(), "Legal name");
    root.querySelector<HTMLButtonElement>(".inspector-footer [data-inspector-save]")!.click();
    expect(controller.hasPendingChanges("fullName")).toBe(false);
    expect(titleParts(element)).toEqual(["Legal name", "Text"]);
    controller.undo();
    await settle();
    expect(titleParts(element)).toEqual(["Full name", "Text"]);
    controller.redo();
    await settle();
    expect(titleParts(element)).toEqual(["Legal name", "Text"]);
  });

  it("names the next component when the selection moves with the sheet up", async () => {
    const element = await mount();
    await openSheet(element, "fullName");
    element.builder!.activeController.select("country");
    await until(() => titleParts(element)[0] === "Country");
    expect(wrap(element).dataset.sheet).toBe("props");
    expect(titleParts(element)).toEqual(["Country", "Select"]);
    expect(dialogName(element)).toBe("Country Select");
  });

  it("is dragged from the name as from the rest of the row", async () => {
    const element = await mount();
    const clock = holdClock();
    await openSheet(element, "fullName");
    const name = title(element).firstElementChild as HTMLElement;
    pointer("pointerdown", name, 200, 500);
    clock.t += 200;
    pointer("pointermove", name, 200, 540);
    expect(propsEl(element).style.transform).toBe("translateY(40px)");
    expect(head(element).style.transform).toBe("translateY(40px)");
    pointer("pointerup", name, 200, 540);
    expect(propsEl(element).style.transform).toBe("");
    swipe(clock, name, 0, -60, 400);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
  });

  it("leaves the side sheets' row and names as they were, the Form panel's sheet keeping its own name", async () => {
    const element = await mount();
    await openSheet(element, "fullName");
    q(element, "[data-sheet-close]").click();
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(propsEl(element).hasAttribute("aria-labelledby")).toBe(false);
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).dataset.sheet).toBe("side");
    expect(title(element).hidden).toBe(true);
    expect(head(element).hasAttribute("data-titled")).toBe(false);
    const side = q(element, "[data-side]");
    expect(side.getAttribute("aria-label")).toBe("Outline");
    expect(side.hasAttribute("aria-labelledby")).toBe(false);
    q(element, "[data-sheet-close]").click();
    element.builder!.activeController.select("fullName");
    q(element, '[data-strip] [data-panel="form"]').click();
    expect(wrap(element).dataset.sheet).toBe("side");
    expect(title(element).hidden).toBe(true);
    const form = q(element, "datum-builder-form-panel").shadowRoot!;
    await until(() => form.querySelector(".inspector-head strong"));
    expect(form.querySelector(".inspector-head strong")!.textContent).toBe("Form");
    expect(form.querySelector(".inspector-top")!.textContent).not.toContain("Full name");
  });

  it("keeps the name in the panel's head on a computer, where there is no handle row", async () => {
    const element = await mount(undefined, [1100, 800]);
    element.builder!.activeController.select("fullName");
    const root = props(element);
    await until(() => root.querySelector("[data-inspector-title] strong"));
    expect(root.querySelector("[data-inspector-title] strong")!.textContent).toBe("Full name");
    expect(root.querySelector("[data-inspector-title] [data-inspector-more]")).not.toBeNull();
    expect(root.querySelector(".inspector-find-box [data-inspector-more]")).toBeNull();
    expect(head(element).hidden).toBe(true);
    expect(propsEl(element).hasAttribute("role")).toBe(false);
    expect(propsEl(element).hasAttribute("aria-labelledby")).toBe(false);
  });
});
