import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * A folded section of the inspector says what is inside it, after its name: "Set: Label,
 * Description +2" when something in it is set, otherwise "Holds: Data key, When hidden". Two names
 * at most are shown, then how many more; the whole list is there for a screen reader as text, the
 * shortened one hidden from it. An open section says nothing more than its name. Folding a section
 * reads what is set at that moment, a value typed a moment ago included. Which sections start open
 * does not change, and a search's or "Show set only"'s groups are not sections and say nothing.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

/** The sample form, its Full name with a few texts set in Content. */
function definition(): FormDefinition {
  const base = sampleDefinition();
  const fullName = base.root.children!.content!.find((node) => node.id === "fullName")!;
  fullName.configuration = {
    ...(fullName.configuration as Record<string, unknown>),
    description: "As on your passport",
    placeholder: "Ada Lovelace",
    tooltip: "Your legal name"
  };
  return base;
}

async function mount(form: FormDefinition = definition()): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(
    () =>
      inspector(element).querySelector(`[data-inspector-title] strong`) !== null &&
      element.builder!.controller.selectedComponentId() === id
  );
}

async function formPanel(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector("[data-inspector-save]"));
  return panel.shadowRoot!;
}

const words = (element: Element | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const section = (root: ShadowRoot, id: string): HTMLDetailsElement =>
  root.querySelector<HTMLDetailsElement>(`details[data-inspector-section="${id}"]`)!;

/**
 * Folds or opens a section as a click on its heading does, and waits for the panel to hear of it.
 * A paint still on its way from the selection can redraw the section before its `toggle` event
 * arrives, as a second click would undo the first; then it is folded again.
 */
async function setOpen(root: ShadowRoot, id: string, open: boolean): Promise<void> {
  for (let tries = 0; tries < 5 && section(root, id).open !== open; tries++) {
    section(root, id).open = open;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(section(root, id).open).toBe(open);
}

/** What a section's heading shows after its name, and what it gives a screen reader in its place. */
function summaryOf(root: ShadowRoot, id: string): { shown: string; read: string; hidden: string | null } | undefined {
  const heading = section(root, id).querySelector(":scope > summary")!;
  const shown = heading.querySelector("[data-section-summary]");
  if (!shown) {
    return undefined;
  }
  return {
    shown: words(shown),
    read: words(heading.querySelector("[data-section-summary-full]")),
    hidden: shown.getAttribute("aria-hidden")
  };
}

/** The heading's text as a screen reader gets it: everything but what is hidden from it. */
function spoken(root: ShadowRoot, id: string): string {
  const heading = section(root, id).querySelector(":scope > summary")!.cloneNode(true) as Element;
  heading.querySelectorAll('[aria-hidden="true"]').forEach((part) => part.remove());
  return words(heading);
}

describe("a folded section says what is inside it", () => {
  it("names two of what is set in it and counts the rest, the whole list read out", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await setOpen(root, "content", false);
    expect(summaryOf(root, "content")).toEqual({
      shown: "Set: Label, Description +2",
      read: ", Set: Label, Description, Placeholder, and Tooltip",
      hidden: "true"
    });
    expect(spoken(root, "content")).toBe("Content, Set: Label, Description, Placeholder, and Tooltip");
    // The count is a part of its own, which a narrow heading's ellipsis does not cut.
    expect(words(section(root, "content").querySelector("summary [data-section-summary] > :last-child"))).toBe("+2");
  });

  it("says what a section holds where nothing in it is set", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await setOpen(root, "data", false);
    expect(summaryOf(root, "data")).toEqual({
      shown: "Holds: Data key, When hidden",
      read: ", Holds: Data key and When hidden",
      hidden: "true"
    });
  });

  it("names one alone, with no count, where only one is set", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await setOpen(root, "validation", false);
    expect(summaryOf(root, "validation")?.shown).toBe("Set: Required");
    expect(summaryOf(root, "validation")?.read).toBe(", Set: Required");
  });

  it("says nothing more than its name while open, and starts every section open as before", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const sections = [...root.querySelectorAll<HTMLDetailsElement>("details[data-inspector-section]")];
    expect(sections.length).toBeGreaterThan(2);
    expect(sections.every((details) => details.open)).toBe(true);
    expect(root.querySelector("[data-section-summary]")).toBeNull();
    expect(words(section(root, "content").querySelector("summary"))).toBe("Content");
    // Opened again, the words go.
    await setOpen(root, "content", false);
    expect(summaryOf(root, "content")).toBeDefined();
    await setOpen(root, "content", true);
    expect(summaryOf(root, "content")).toBeUndefined();
    expect(words(section(root, "content").querySelector("summary"))).toBe("Content");
  });

  it("reads what is set when it folds, a value just typed included, and keeps saying it on the next paint", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const dataKey = root.querySelector<HTMLInputElement>('input[data-prop="dataKey"]')!;
    dataKey.value = "legalName";
    dataKey.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await setOpen(root, "data", false);
    expect(summaryOf(root, "data")?.shown).toBe("Set: Data key");
    // The panel paints again (another component, then this one): the section is still folded, and says so.
    await select(element, "country");
    await select(element, "fullName");
    expect(section(inspector(element), "data").open).toBe(false);
    expect(summaryOf(inspector(element), "data")?.shown).toBe("Set: Data key");
  });

  it("says it on the Style tab, for that tab's sections", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    root.querySelector<HTMLElement>('[data-inspector-tab="style"]')!.click();
    await until(() => section(inspector(element), "presentation"));
    await setOpen(inspector(element), "presentation", false);
    expect(summaryOf(inspector(element), "presentation")?.shown).toBe("Holds: Hide label, CSS classes");
  });

  it("says it for the Form panel's own sections", async () => {
    const element = await mount();
    const root = await formPanel(element);
    await setOpen(root, "identity", false);
    expect(summaryOf(root, "identity")?.shown).toBe("Set: Form ID, Version +1");
  });

  it("keeps saying it for the Form panel's own sections and a mode's settings when the panel paints again", async () => {
    // A journey, so the Journeys side adds its section to the form's settings.
    const element = await mount({
      ...definition(),
      journey: { journeys: [{ id: "intake", name: "Intake", pages: [{ id: "about", components: ["fullName"] }] }] }
    });
    let root = await formPanel(element);
    await until(() => root.querySelector('details[data-mode-settings="journeys"]'));
    const mode = "mode-journeys";
    await setOpen(root, "identity", false);
    await setOpen(root, mode, false);
    const folded = { identity: summaryOf(root, "identity"), mode: summaryOf(root, mode) };
    expect(folded.identity?.shown).toBe("Set: Form ID, Version +1");
    expect(folded.mode?.shown).toBe("Set: Opens as");
    // A choice drafted in Browser assistants paints the panel again, every section drawn anew.
    const assistants = root.querySelector<HTMLSelectElement>("[data-agent-tools]")!;
    assistants.value = "allowed";
    assistants.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await until(() => !root.contains(assistants));
    root = await formPanel(element);
    expect(section(root, "identity").open).toBe(false);
    expect(section(root, mode).open).toBe(false);
    expect(summaryOf(root, "identity")).toEqual(folded.identity);
    expect(summaryOf(root, mode)).toEqual(folded.mode);
  });

  it("brings a section folded by its stuck heading to the top of the body, where its words are seen", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    // Once a fold has been heard, the selection's paints have landed and the body stays the one drawn.
    await setOpen(root, "data", false);
    const body = root.querySelector<HTMLElement>(".inspector-body")!;
    // jsdom lays nothing out: the body is scrolled 1,291px, at 100px down the page, and Validation's
    // heading is stuck at its top while the section's own place, which it folds back to, is 259px above.
    let scrollTop = 1291;
    Object.defineProperty(body, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      }
    });
    const at = (top: number) => () =>
      ({ top, bottom: top + 44, left: 0, right: 300, width: 300, height: 44 }) as DOMRect;
    body.getBoundingClientRect = at(100);
    section(root, "validation").getBoundingClientRect = at(100 - 259);
    await setOpen(root, "validation", false);
    expect(scrollTop).toBe(1291 - 259);
    // A section folded where its heading already is in view leaves the body where it was.
    section(root, "behavior").getBoundingClientRect = at(100 + 120);
    await setOpen(root, "behavior", false);
    expect(scrollTop).toBe(1291 - 259);
  });

  it("draws no such words over a search's results or what Show set only lists", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await setOpen(root, "content", false);
    const filter = root.querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.value = "label";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => inspector(element).querySelector(".inspector-found"));
    expect(inspector(element).querySelector("[data-section-summary]")).toBeNull();
    filter.value = "";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => inspector(element).querySelector(".inspector-found") === null);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-set-only]")!.click();
    await until(() => inspector(element).querySelector(".inspector-found"));
    expect(inspector(element).querySelector("[data-section-summary]")).toBeNull();
  });
});
