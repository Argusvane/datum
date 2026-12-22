import { afterEach, describe, expect, it, vi } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * On a phone, the sheet that is up keeps its bottom (its footer, and the box being typed in)
 * above the on-screen keyboard. jsdom has no keyboard, no layout and no visualViewport: the cases
 * stand one in, change its height and top, and raise its resize and scroll as a browser does,
 * then read what the shell wrote on its box. How it looks is the harness's (npm run
 * builder:browser) and a real phone's.
 */

/** A visualViewport the case moves: as tall as the window until a keyboard comes up. */
class FakeVisualViewport extends EventTarget {
  public offsetTop = 0;
  public offsetLeft = 0;
  public pageTop = 0;
  public pageLeft = 0;
  public scale = 1;
  public constructor(
    public width: number,
    public height: number
  ) {
    super();
  }

  /** The keyboard comes up over the bottom `px`, or goes (0). */
  public keyboard(px: number, windowHeight: number): void {
    this.height = windowHeight - px;
    this.dispatchEvent(new Event("resize"));
  }

  /** The browser scrolls what is in view down by `px`. */
  public scrollTo(px: number): void {
    this.offsetTop = px;
    this.dispatchEvent(new Event("scroll"));
  }
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.style.overflow = "";
  vi.restoreAllMocks();
  // @ts-expect-error put back what a case stood in
  delete window.visualViewport;
  Object.defineProperty(window, "innerHeight", { value: 768, configurable: true, writable: true });
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const q = <T extends HTMLElement = HTMLElement>(element: DatumFormBuilderElement, selector: string): T =>
  shell(element).querySelector<T>(selector)!;
const wrap = (element: DatumFormBuilderElement): HTMLElement => q(element, "[data-shell=wrap]");
const canvas = (element: DatumFormBuilderElement): ShadowRoot => q(element, "datum-builder-canvas").shadowRoot!;
const form = (element: DatumFormBuilderElement): ShadowRoot =>
  canvas(element).querySelector<HTMLElement>("datum-form-renderer[data-preview]")!.shadowRoot!;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** What the shell told the sheets: the inset, the room, and whether a keyboard is up. */
const told = (element: DatumFormBuilderElement): { keyboard: boolean; inset: string; room: string } => ({
  keyboard: wrap(element).hasAttribute("data-keyboard"),
  inset: wrap(element).style.getPropertyValue("--db-keyboard-inset"),
  room: wrap(element).style.getPropertyValue("--db-keyboard-room")
});
const nothing = { keyboard: false, inset: "", room: "" };

/** Stands a visualViewport in for the window, as tall as it; answers it with its listeners counted. */
function standViewport(width: number, height: number): { viewport: FakeVisualViewport; listening: () => string[] } {
  const viewport = new FakeVisualViewport(width, height);
  const on = new Map<string, number>();
  const add = viewport.addEventListener.bind(viewport);
  const remove = viewport.removeEventListener.bind(viewport);
  viewport.addEventListener = (type: string, ...rest: unknown[]): void => {
    on.set(type, (on.get(type) ?? 0) + 1);
    add(type, ...(rest as [EventListener]));
  };
  viewport.removeEventListener = (type: string, ...rest: unknown[]): void => {
    on.set(type, (on.get(type) ?? 0) - 1);
    remove(type, ...(rest as [EventListener]));
  };
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true, writable: true });
  return {
    viewport,
    listening: () =>
      [...on.entries()]
        .filter(([, count]) => count > 0)
        .map(([type]) => type)
        .sort()
  };
}

function resizeTo(element: DatumFormBuilderElement, width: number, height: number): void {
  wrap(element).getBoundingClientRect = () =>
    ({ width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect;
  window.dispatchEvent(new Event("resize"));
}

async function mount(size: [number, number] = [390, 844]): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = sampleDefinition();
  document.body.append(element);
  await until(() => (form(element) as ShadowRoot | null)?.querySelector('[data-component-id="fullName"]'));
  await settle();
  resizeTo(element, size[0], size[1]);
  return element;
}

/** The settings sheet over Full name; answers its Label box. */
async function openSettings(element: DatumFormBuilderElement): Promise<HTMLInputElement> {
  element.builder!.activeController.select("fullName");
  await settle();
  canvas(element).querySelector<HTMLButtonElement>("[data-selection-edit]")!.click();
  expect(wrap(element).dataset.sheet).toBe("props");
  const props = q(element, "datum-builder-properties").shadowRoot!;
  return props.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
}

describe("a phone's sheet and the on-screen keyboard", () => {
  it("lifts the settings sheet by the keyboard's height and gives it the room left in view", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    expect(told(element)).toEqual(nothing);
    viewport.keyboard(338, 844);
    expect(told(element)).toEqual({ keyboard: true, inset: "338px", room: "506px" });
    // The browser scrolls the visual viewport down to the box: the sheet follows what is in view.
    viewport.scrollTo(100);
    expect(told(element)).toEqual({ keyboard: true, inset: "238px", room: "506px" });
    viewport.scrollTo(0);
    // The keyboard goes: nothing is left on the shell.
    viewport.keyboard(0, 844);
    expect(told(element)).toEqual(nothing);
  });

  it("changes nothing while the visual viewport is as tall as the window", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("scroll"));
    expect(told(element)).toEqual(nothing);
    expect(wrap(element).getAttribute("style") ?? "").not.toContain("keyboard");
  });

  it("does not take a pinch zoom for a keyboard", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    // Zoomed in twice: half the window is in view, at twice the size, and nothing covers it.
    viewport.scale = 2;
    viewport.height = 422;
    viewport.dispatchEvent(new Event("resize"));
    expect(told(element)).toEqual(nothing);
    // Zoomed in twice with a keyboard up: what is in view, at twice the size, is half what the window holds above it.
    viewport.height = 211;
    viewport.dispatchEvent(new Event("resize"));
    expect(told(element).keyboard).toBe(true);
  });

  it("listens to the visual viewport only while a sheet is up", async () => {
    const { viewport, listening } = standViewport(390, 844);
    const element = await mount();
    expect(listening()).toEqual([]);
    await openSettings(element);
    expect(listening()).toEqual(["resize", "scroll"]);
    q(element, "[data-sheet-close]").click();
    expect(wrap(element).dataset.sheet).toBeUndefined();
    expect(listening()).toEqual([]);
    // No sheet: a keyboard (a box on the canvas) leaves the shell alone.
    viewport.keyboard(338, 844);
    expect(told(element)).toEqual(nothing);
  });

  it("lifts a sheet opened over a keyboard already up as it opens, before any frame is drawn", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    // A box on the canvas has the keyboard up before any sheet is.
    viewport.keyboard(338, 844);
    expect(told(element)).toEqual(nothing);
    // Read in the same task as the click: no frame comes between.
    await openSettings(element);
    expect(told(element)).toEqual({ keyboard: true, inset: "338px", room: "506px" });
  });

  it("puts the sheet back and stops listening when the sheet goes with the keyboard up", async () => {
    const { viewport, listening } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    viewport.keyboard(338, 844);
    expect(told(element).keyboard).toBe(true);
    q(element, "[data-sheet-close]").click();
    expect(told(element)).toEqual(nothing);
    expect(listening()).toEqual([]);
  });

  it("stops listening when the builder leaves the page", async () => {
    const { listening } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    expect(listening()).toEqual(["resize", "scroll"]);
    element.remove();
    expect(listening()).toEqual([]);
  });

  it("does not change the height remembered for the sheet: it is as it was when the keyboard goes", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    await openSettings(element);
    const grab = q(element, "[data-sheet-grab]");
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    viewport.keyboard(338, 844);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    expect(grab.getAttribute("aria-expanded")).toBe("false");
    viewport.keyboard(0, 844);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(false);
    // Raised by the author, it stays raised through a keyboard too.
    grab.click();
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    viewport.keyboard(338, 844);
    viewport.keyboard(0, 844);
    expect(wrap(element).hasAttribute("data-sheet-tall")).toBe(true);
    expect(grab.getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the box being typed in in view when the keyboard moves the sheet", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    const label = await openSettings(element);
    label.focus();
    const scrolled = vi.fn();
    label.scrollIntoView = scrolled;
    viewport.keyboard(338, 844);
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    // The same keyboard again moves nothing, and scrolls nothing.
    scrolled.mockClear();
    viewport.dispatchEvent(new Event("resize"));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("lifts a side panel's sheet and the menu drawer as it lifts the settings sheet", async () => {
    const { viewport } = standViewport(390, 844);
    const element = await mount();
    q(element, '[data-strip] [data-panel="outline"]').click();
    expect(wrap(element).dataset.sheet).toBe("side");
    viewport.keyboard(338, 844);
    expect(told(element)).toEqual({ keyboard: true, inset: "338px", room: "506px" });
    q(element, "[data-sheet-close]").click();
    expect(told(element)).toEqual(nothing);
    q(element, "[data-menu-open]").click();
    expect(wrap(element).dataset.sheet).toBe("menu");
    expect(told(element)).toEqual({ keyboard: true, inset: "338px", room: "506px" });
  });

  it("does nothing on a computer, where there are no sheets", async () => {
    const { viewport, listening } = standViewport(1280, 800);
    const element = await mount([1280, 800]);
    element.builder!.activeController.select("fullName");
    await settle();
    viewport.keyboard(300, 800);
    expect(listening()).toEqual([]);
    expect(told(element)).toEqual(nothing);
  });

  it("does nothing where there is no visualViewport (an older browser)", async () => {
    const element = await mount();
    expect(window.visualViewport ?? undefined).toBeUndefined();
    await openSettings(element);
    expect(told(element)).toEqual(nothing);
  });
});
