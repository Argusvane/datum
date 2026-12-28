import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import {
  QUICK_ADD_SIZE,
  quickAddShown
} from "../../../engine/form-engine/builder/web-component/panels/quick-add-card.js";

import { sampleDefinition, until } from "./helpers.js";

/** The canvas's quick add: the + on a component's bottom edge, and the card it opens. */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const canvasEl = (element: DatumFormBuilderElement): HTMLElement & { previewing: boolean } =>
  shell(element).querySelector("datum-builder-canvas")! as HTMLElement & { previewing: boolean };
const canvas = (element: DatumFormBuilderElement): ShadowRoot => canvasEl(element).shadowRoot!;
const form = (element: DatumFormBuilderElement): ShadowRoot =>
  canvas(element).querySelector("datum-form-renderer[data-preview]")!.shadowRoot!;
const plus = (element: DatumFormBuilderElement, id: string): HTMLButtonElement | null =>
  form(element).querySelector<HTMLButtonElement>(`[data-db-add-after="${id}"]`);
const card = (element: DatumFormBuilderElement): HTMLElement | null =>
  canvas(element).querySelector<HTMLElement>("[data-quick-add]");
const shown = (element: DatumFormBuilderElement): string[] =>
  [...card(element)!.querySelectorAll<HTMLElement>("[data-quick-add-type]")].map(
    (button) => button.dataset.quickAddType!
  );
const ids = (element: DatumFormBuilderElement): string[] =>
  (element.builder!.controller.treeView().slots[0]?.children ?? []).map((child) => child.id);

async function mount(
  definition: FormDefinition = sampleDefinition(),
  hidden?: string
): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  if (hidden) {
    element.setAttribute("hidden-panels", hidden);
  }
  element.definition = definition;
  document.body.append(element);
  await until(() =>
    shell(element).querySelector("datum-builder-canvas")?.shadowRoot?.querySelector("datum-form-renderer")
  );
  await until(() => plus(element, "country"));
  return element;
}

async function open(element: DatumFormBuilderElement, id: string): Promise<HTMLElement> {
  plus(element, id)!.click();
  // The card is a lazy chunk: the first press waits for it.
  await until(() => card(element));
  return card(element)!;
}

function withSteps(): FormDefinition {
  const definition = sampleDefinition();
  definition.root.children!.content!.push({
    id: "wizard",
    type: "steps",
    configuration: {},
    children: {
      content: [{ id: "about", type: "step", configuration: { label: "About you" }, children: { content: [] } }]
    }
  });
  return definition;
}

describe("the quick add's +", () => {
  it("is on every component's box, named, out of the Tab order, and gone while the form is tried", async () => {
    const element = await mount();
    const button = plus(element, "country")!;
    expect(button.title).toBe("Add after Country");
    expect(button.tabIndex).toBe(-1);
    // Outside the leaf, which is inert: the + answers a click.
    expect(button.closest("[inert]")).toBeNull();
    canvasEl(element).previewing = true;
    await until(() => plus(element, "country") === null);
  });
});

describe("the quick add's card", () => {
  it("reads the host's words for its texts, which load with the card, and English for a key the host leaves out", async () => {
    const element = await mount();
    element.textCatalog = {
      fr: { "canvas.quickAdd.dialog": "Ajouter un composant", "canvas.quickAdd.filter": "Filtrer les composants" }
    };
    element.textLocale = "fr";
    const opened = await open(element, "country");
    expect(opened.getAttribute("aria-label")).toBe("Ajouter un composant");
    expect(opened.querySelector<HTMLInputElement>("[data-quick-add-filter]")!.placeholder).toBe(
      "Filtrer les composants…"
    );
    expect(opened.querySelector(".quick-add-where")!.textContent).toBe("Goes after Country");
  });

  it("offers the common types that fit, says where the new one goes, and adds it straight after", async () => {
    const element = await mount();
    const opened = await open(element, "country");
    expect(opened.getAttribute("role")).toBe("dialog");
    expect(shown(element)).toEqual(["text", "textarea", "number", "date", "select", "radio"]);
    expect(opened.querySelector(".quick-add-where")!.textContent).toBe("Goes after Country");
    expect(plus(element, "country")!.getAttribute("aria-expanded")).toBe("true");
    // The filter has focus; typing narrows, Enter adds the first.
    const filter = opened.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
    expect(canvas(element).activeElement).toBe(filter);
    filter.value = "num";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    expect(shown(element)).toEqual(["number"]);
    const place = ids(element).indexOf("country");
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(card(element)).toBeNull();
    const added = element.builder!.controller.selectedComponentId()!;
    expect(ids(element)[place + 1]).toBe(added);
    expect(element.builder!.controller.treeView().slots[0]!.children[place + 1]!.type).toBe("number");
  });

  it("adds the type pressed, and says so when nothing that fits matches", async () => {
    const element = await mount();
    const opened = await open(element, "country");
    opened.querySelector<HTMLButtonElement>('[data-quick-add-type="date"]')!.click();
    const place = ids(element).indexOf("country");
    expect(element.builder!.controller.treeView().slots[0]!.children[place + 1]!.type).toBe("date");
    const again = await open(element, "country");
    const filter = again.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
    filter.value = "zzz";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    expect(shown(element)).toEqual([]);
    expect(again.querySelector<HTMLElement>("[data-quick-add-none]")!.hidden).toBe(false);
  });

  it("keeps focus in the filter through a press on the card or its +, so the click still finds the card", async () => {
    const element = await mount();
    const opened = await open(element, "country");
    // A press whose default is not prevented blurs the filter in Safari, which focuses no button: the card went before the click.
    const press = (target: Element): boolean =>
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, cancelable: true }));
    const type = opened.querySelector('[data-quick-add-type="select"]')!;
    expect(press(type)).toBe(false);
    expect(press(opened.querySelector("[data-quick-add-all]")!)).toBe(false);
    expect(press(opened.querySelector(".quick-add-where")!)).toBe(false);
    expect(press(plus(element, "country")!)).toBe(false);
    // The filter takes its own press (the caret), and another component's + is no part of this card.
    expect(press(opened.querySelector("[data-quick-add-filter]")!)).toBe(true);
    expect(press(plus(element, "fullName")!)).toBe(true);
    plus(element, "country")!.click();
    expect(card(element)).toBeNull();
    expect(press(plus(element, "country")!)).toBe(true);
  });

  it("offers only what the slot takes: after a step, a step", async () => {
    const element = await mount(withSteps());
    await until(() => plus(element, "about"));
    await open(element, "about");
    expect(shown(element)).toEqual(["step"]);
  });

  it("closes on Escape with focus back on the canvas, and on a second press of its +", async () => {
    const element = await mount();
    const opened = await open(element, "country");
    opened
      .querySelector("[data-quick-add-filter]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(card(element)).toBeNull();
    expect(canvas(element).activeElement).toBe(canvas(element).querySelector(".canvas-page"));
    expect(plus(element, "country")!.hasAttribute("aria-expanded")).toBe(false);
    await open(element, "country");
    plus(element, "country")!.click();
    expect(card(element)).toBeNull();
  });

  it("moves among the types with the arrows, three across, and back up to the filter", async () => {
    const element = await mount();
    const opened = await open(element, "country");
    const filter = opened.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
    const key = (target: Element, name: string): void => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    };
    const focused = (): string | undefined =>
      (canvas(element).activeElement as HTMLElement | null)?.dataset.quickAddType;
    key(filter, "ArrowDown");
    expect(focused()).toBe("text");
    key(canvas(element).activeElement!, "ArrowRight");
    expect(focused()).toBe("textarea");
    key(canvas(element).activeElement!, "ArrowDown");
    expect(focused()).toBe("select");
    key(canvas(element).activeElement!, "End");
    expect(focused()).toBe("radio");
    key(canvas(element).activeElement!, "ArrowUp");
    key(canvas(element).activeElement!, "ArrowUp");
    expect(canvas(element).activeElement).toBe(filter);
  });

  it("opens the palette from All components, with the component selected so the palette adds after it", async () => {
    const element = await mount();
    element.builder!.panel = undefined;
    const opened = await open(element, "country");
    opened.querySelector<HTMLButtonElement>("[data-quick-add-all]")!.click();
    expect(card(element)).toBeNull();
    expect(element.builder!.controller.selectedComponentId()).toBe("country");
    expect(element.builder!.panel).toBe("components");
  });

  it("has no All components where the page leaves the palette out", async () => {
    const element = await mount(sampleDefinition(), "components");
    const opened = await open(element, "country");
    expect(opened.querySelector("[data-quick-add-all]")).toBeNull();
    expect(shown(element).length).toBe(QUICK_ADD_SIZE);
  });
});

describe("the + before the first in a slot", () => {
  const before = (element: DatumFormBuilderElement, id: string): HTMLButtonElement | null =>
    form(element).querySelector<HTMLButtonElement>(`[data-db-add-before="${id}"]`);

  it("is on the first component of each slot only, and adds before it", async () => {
    const element = await mount(withSteps());
    await until(() => plus(element, "about"));
    expect(before(element, "fullName")).not.toBeNull();
    expect(before(element, "about")).not.toBeNull();
    expect(before(element, "country")).toBeNull();
    expect(before(element, "fullName")!.tabIndex).toBe(-1);
    // Each + names its place: a container's and its last field's show at once.
    expect(before(element, "fullName")!.title).toBe("Add before Full name");
    expect(plus(element, "about")!.title).toBe("Add after About you");
    before(element, "fullName")!.click();
    await until(() => card(element));
    const opened = card(element)!;
    expect(opened.querySelector(".quick-add-where")!.textContent).toBe("Goes before Full name");
    // The Components panel adds after the selection: it has no way to the place before the first.
    expect(opened.querySelector("[data-quick-add-all]")).toBeNull();
    expect(before(element, "fullName")!.getAttribute("aria-expanded")).toBe("true");
    opened.querySelector<HTMLButtonElement>('[data-quick-add-type="date"]')!.click();
    const added = element.builder!.controller.selectedComponentId()!;
    expect(ids(element)[0]).toBe(added);
    expect(ids(element)[1]).toBe("fullName");
    expect(element.builder!.controller.treeView().slots[0]!.children[0]!.type).toBe("date");
  });
});

describe("the quick add from the keyboard", () => {
  const page = (element: DatumFormBuilderElement): HTMLElement =>
    canvas(element).querySelector<HTMLElement>(".canvas-page")!;
  const addAfter = (element: DatumFormBuilderElement): HTMLButtonElement =>
    canvas(element).querySelector<HTMLButtonElement>('[data-selection-action="add"]')!;

  async function selected(element: DatumFormBuilderElement, id: string): Promise<void> {
    element.builder!.controller.select(id);
    await until(() => !canvas(element).querySelector<HTMLElement>("[data-selection-zone]")!.hidden);
  }

  it("opens with A on the canvas, after the selection, and Escape gives the canvas its focus back", async () => {
    const element = await mount();
    await selected(element, "country");
    page(element).focus();
    page(element).dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, composed: true }));
    await until(() => card(element));
    expect(card(element)!.querySelector(".quick-add-where")!.textContent).toBe("Goes after Country");
    const filter = card(element)!.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
    expect(canvas(element).activeElement).toBe(filter);
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(card(element)).toBeNull();
    expect(canvas(element).activeElement).toBe(page(element));
  });

  it("opens from the selection toolbar's Add after, which says it is open and takes focus back", async () => {
    const element = await mount();
    await selected(element, "country");
    const button = addAfter(element);
    expect(button.getAttribute("aria-label")).toBe("Add after");
    expect(button.getAttribute("data-tip")).toBe("Add a component after it (A)");
    expect(button.disabled).toBe(false);
    button.focus();
    button.click();
    await until(() => card(element));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    card(element)!
      .querySelector("[data-quick-add-filter]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(card(element)).toBeNull();
    expect(button.hasAttribute("aria-expanded")).toBe(false);
    expect(canvas(element).activeElement).toBe(button);
    // A second press closes it.
    button.click();
    await until(() => card(element));
    button.click();
    expect(card(element)).toBeNull();
  });

  it("leaves Undo to the filter while the card is open: the form is not undone", async () => {
    const element = await mount();
    await selected(element, "country");
    addAfter(element).click();
    await until(() => card(element));
    card(element)!.querySelector<HTMLButtonElement>('[data-quick-add-type="number"]')!.click();
    const after = ids(element);
    await selected(element, "country");
    addAfter(element).click();
    await until(() => card(element));
    const filter = card(element)!.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      filter.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ...modifier, bubbles: true, composed: true, cancelable: true })
      );
    }
    expect(ids(element)).toEqual(after);
    expect(card(element)).not.toBeNull();
  });

  it("adds after the selection, and leaves the keyboard on the canvas with the new one selected", async () => {
    const element = await mount();
    await selected(element, "country");
    addAfter(element).click();
    await until(() => card(element));
    card(element)!.querySelector<HTMLButtonElement>('[data-quick-add-type="number"]')!.click();
    const place = ids(element).indexOf("country");
    const added = element.builder!.controller.selectedComponentId()!;
    expect(ids(element)[place + 1]).toBe(added);
    expect(canvas(element).activeElement).toBe(page(element));
  });
});

describe("the attached selection toolbar", () => {
  type Box = { left: number; top: number; right: number; bottom: number };
  const rect = (box: Box): DOMRect =>
    ({
      ...box,
      x: box.left,
      y: box.top,
      width: box.right - box.left,
      height: box.bottom - box.top,
      toJSON: () => box
    }) as DOMRect;

  it("sits over the selected component's top end corner, held to the top edge when there is no room", async () => {
    const element = await mount();
    element.builder!.controller.select("country");
    const zone = canvas(element).querySelector<HTMLElement>("[data-selection-zone]")!;
    await until(() => !zone.hidden);
    const pane = canvas(element).querySelector<HTMLElement>(".panel--canvas")!;
    const bar = canvas(element).querySelector<HTMLElement>("[data-selection-bar]")!;
    const row = canvas(element).querySelector<HTMLElement>("[data-canvas-bar-zone]")!;
    const node = form(element).querySelector<HTMLElement>('.db-node[data-component-id="country"]')!;
    let nodeTop = 300;
    pane.getBoundingClientRect = () => rect({ left: 0, top: 0, right: 1000, bottom: 700 });
    zone.getBoundingClientRect = () => rect({ left: 100, top: 0, right: 900, bottom: 40 });
    row.getBoundingClientRect = () => rect({ left: 100, top: 12, right: 900, bottom: 56 });
    node.getBoundingClientRect = () => rect({ left: 200, top: nodeTop, right: 760, bottom: nodeTop + 80 });
    Object.defineProperty(bar, "offsetHeight", { configurable: true, value: 40 });
    Object.defineProperty(bar, "offsetWidth", { configurable: true, value: 300 });
    const { placeSelectionBar } =
      await import("../../../engine/form-engine/builder/web-component/panels/canvas-selection-place.js");
    const place = (): void => placeSelectionBar(canvasEl(element) as never);
    place();
    // Above the component, 6 over it; its end edge 140 in from the zone's.
    expect(zone.style.getPropertyValue("--selection-top")).toBe("254px");
    expect(zone.style.getPropertyValue("--selection-end")).toBe("140px");
    expect(zone.hasAttribute("data-held")).toBe(false);
    // Scrolled up under the top edge: held below the sheet's row (or the edge), its tips opening below.
    nodeTop = 20;
    place();
    expect(zone.style.getPropertyValue("--selection-top")).toBe(row.hidden ? "12px" : "62px");
    expect(zone.hasAttribute("data-held")).toBe(true);
    // Scrolled out below: held on the bottom edge.
    nodeTop = 2000;
    place();
    expect(zone.style.getPropertyValue("--selection-top")).toBe("648px");
  });
});

describe("quickAddShown", () => {
  const entry = (type: string, label: string): { type: string; label: string } => ({ type, label });
  const fitting = [
    entry("signature", "Signature"),
    entry("number", "Number"),
    entry("text", "Text"),
    entry("panel", "Panel")
  ];

  it("puts the common types first, then the slot's own, up to six", () => {
    expect(quickAddShown(fitting, "").map((item) => item.type)).toEqual(["text", "number", "signature", "panel"]);
  });

  it("matches the label or the type, any case", () => {
    expect(quickAddShown(fitting, "SIG").map((item) => item.type)).toEqual(["signature"]);
    expect(quickAddShown(fitting, "pan").map((item) => item.type)).toEqual(["panel"]);
  });
});
