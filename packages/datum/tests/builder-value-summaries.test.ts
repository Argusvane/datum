import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import { sourceHash, type FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The rows that stand for a list or a path say what it holds: the Options and Validation messages
 * rows name two of their entries and count the rest, with every name for a screen reader; and Saves
 * to is a read-only box that wraps, so a long path shows in full, with the keys of a one-line box.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const PROVINCES = [
  { value: "ab", label: "Alberta" },
  { value: "bc", label: "British Columbia" },
  { value: "sk", label: "Saskatchewan" }
];

function definition(province: Record<string, unknown> = {}): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push(
    { id: "province", type: "select", configuration: { label: "Province", options: PROVINCES, ...province } },
    {
      id: "applicant",
      type: "container",
      configuration: { label: "Applicant" },
      children: { content: [{ id: "provinceOrTerritory", type: "text", configuration: { label: "Where" } }] }
    }
  );
  return base;
}

async function mount(form: FormDefinition = definition()): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  element.builder!.shadowRoot!.querySelector("datum-builder-properties")!.shadowRoot!;
const one = <T extends HTMLElement = HTMLElement>(element: DatumFormBuilderElement, selector: string): T | null =>
  inspector(element).querySelector<T>(selector);

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => one<HTMLInputElement>(element, 'input[data-prop="id"]')?.value === id);
}

async function open(province: Record<string, unknown> = {}): Promise<DatumFormBuilderElement> {
  const element = await mount(definition(province));
  await select(element, "province");
  return element;
}

const words = (element: Element | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
/** What a row's line shows: the part a screen reader is not given. */
const shown = (row: HTMLElement | null): string => words(row?.querySelector('[aria-hidden="true"]') ?? row);
/** What a screen reader is given in the line's place. */
const read = (row: HTMLElement | null): string => {
  const copy = row!.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((part) => part.remove());
  return words(copy);
};
const options = (element: DatumFormBuilderElement): HTMLElement | null => one(element, "[data-options-count]");
const messages = (element: DatumFormBuilderElement): HTMLElement | null => one(element, "[data-messages-count]");

function pressed(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe("the Options row", () => {
  it("names two options and counts the rest, and gives a screen reader every one", async () => {
    const element = await open();
    expect(shown(options(element))).toBe("3 options: Alberta, British Columbia, +1");
    expect(read(options(element))).toBe("3 options: Alberta, British Columbia, and Saskatchewan");
    // The button keeps its words.
    expect(words(one(element, "[data-options-edit]"))).toBe("Edit options…");
  });

  it("names one option, or both of two, with nothing to count", async () => {
    const element = await open({ options: PROVINCES.slice(0, 1) });
    expect(shown(options(element))).toBe("1 option: Alberta");
    expect(read(options(element))).toBe("1 option: Alberta");
    element.builder!.controller.setDraftProperty("province", "options", PROVINCES.slice(0, 2));
    await until(() => shown(options(element)).startsWith("2"));
    expect(shown(options(element))).toBe("2 options: Alberta, British Columbia");
    expect(read(options(element))).toBe("2 options: Alberta and British Columbia");
  });

  it("names an option without a label by its value, and counts one with neither", async () => {
    const element = await open({
      options: [{ value: "ab" }, { value: "", label: "" }, { value: "bc", label: "  " }, { value: "sk", label: "Sask" }]
    });
    expect(shown(options(element))).toBe("4 options: ab, bc, +2");
    element.builder!.controller.setDraftProperty("province", "options", [{ value: "ab" }, { value: "", label: "" }]);
    await until(() => shown(options(element)).startsWith("2"));
    expect(shown(options(element))).toBe("2 options: ab, +1");
  });

  it("names the labels in the form's default language while the canvas shows another", async () => {
    const form = definition();
    const french = form.translations!["fr-CA"]!;
    french.components!.province = {
      options: { bc: { label: { text: "Colombie-Britannique", source: sourceHash("British Columbia") } } }
    } as never;
    const element = await mount(form);
    element.builder!.setPreviewLocale("fr-CA");
    await select(element, "province");
    expect(shown(options(element))).toBe("3 options: Alberta, British Columbia, +1");
  });

  it("keeps the lines of an empty list and of a named source", async () => {
    const element = await open({ options: [] });
    expect(words(options(element))).toBe("No options yet");
    element.builder!.controller.setDraftProperty("province", "options", PROVINCES);
    element.builder!.controller.setDraftProperty("province", "data.sourceId", "provinces");
    await until(() => words(options(element)).startsWith("From"));
    expect(words(options(element))).toBe("From the data source provinces");
    expect(one(element, "[data-options-edit]")).toBeNull();
  });

  it("escapes what an option's label holds", async () => {
    const element = await open({ options: [{ value: "x", label: "<b>Bold</b> & co" }] });
    expect(shown(options(element))).toBe("1 option: <b>Bold</b> & co");
    expect(options(element)!.querySelector("b")).toBeNull();
  });

  it("says the same in the filter's results and in Show set only", async () => {
    const element = await open();
    const filter = one<HTMLInputElement>(element, "[data-property-filter]")!;
    filter.value = "options";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(shown(one(element, ".inspector-found [data-options-count]"))).toBe(
      "3 options: Alberta, British Columbia, +1"
    );
    filter.value = "";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    one(element, "[data-inspector-set-only]")!.click();
    expect(shown(one(element, ".inspector-found [data-options-count]"))).toBe(
      "3 options: Alberta, British Columbia, +1"
    );
  });
});

describe("the Validation messages row", () => {
  it("names its codes as the messages editor lists them, two and then how many more", async () => {
    const element = await open({
      messages: { required: "Choose one", pattern: "Not that", "host.taken": "Taken" }
    });
    expect(shown(messages(element))).toBe("3 codes: required, pattern, +1");
    expect(read(messages(element))).toBe("3 codes: required, pattern, and host.taken");
    expect(words(one(element, "[data-messages-edit]"))).toBe("Edit messages…");
  });

  it("keeps its own line when no code has a message", async () => {
    const element = await open();
    expect(words(messages(element))).toBe("No messages yet");
  });
});

describe("Saves to", () => {
  const box = (element: DatumFormBuilderElement): HTMLTextAreaElement =>
    one<HTMLTextAreaElement>(element, "[data-saved-as] textarea")!;

  async function onNested(): Promise<DatumFormBuilderElement> {
    const element = await mount();
    await select(element, "provinceOrTerritory");
    return element;
  }

  it("is a read-only box that wraps, named by its label and described by its help", async () => {
    const element = await onNested();
    const path = box(element);
    expect(path.value).toBe("applicant.provinceOrTerritory");
    // The hidden copy that sets how tall the box is holds the same path.
    expect(path.closest<HTMLElement>("[data-grow-text]")!.dataset.growText).toBe(path.value);
    expect(path.readOnly).toBe(true);
    expect(path.disabled).toBe(false);
    expect(path.labels![0]!.textContent).toBe("Saves to");
    expect(path.getAttribute("aria-describedby")).toBe("prop-savedAs-help");
    path.focus();
    expect(inspector(element).activeElement).toBe(path);
    path.select();
    expect(path.value.slice(path.selectionStart, path.selectionEnd)).toBe(path.value);
  });

  it("keeps a one-line box's keys: Enter applies a change, Escape asks before discarding it", async () => {
    const element = await onNested();
    const controller = element.builder!.controller;
    controller.setDraftProperty("provinceOrTerritory", "label", "Province");
    await until(() => controller.hasPendingChanges("provinceOrTerritory"));
    box(element).focus();
    expect(pressed(box(element), "Escape").defaultPrevented).toBe(true);
    expect(one(element, "dialog[data-discard-prompt]")).not.toBeNull();
    expect(controller.hasPendingChanges("provinceOrTerritory")).toBe(true);
    one(element, "[data-discard-keep]")!.click();

    box(element).focus();
    expect(pressed(box(element), "Enter").defaultPrevented).toBe(true);
    expect(controller.hasPendingChanges("provinceOrTerritory")).toBe(false);
  });

  it("leaves Escape to the shell, and asks nothing, when there is no change", async () => {
    const element = await onNested();
    box(element).focus();
    expect(pressed(box(element), "Escape").defaultPrevented).toBe(false);
    expect(one(element, "dialog[data-discard-prompt]")).toBeNull();
  });

  it("takes no paste, with a line break in it or not", async () => {
    const element = await onNested();
    const path = box(element);
    path.focus();
    for (const text of ["other.path", "two\nlines"]) {
      const event = new Event("paste", { bubbles: true, composed: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      path.dispatchEvent(event);
      expect(path.value).toBe("applicant.provinceOrTerritory");
    }
    expect(element.builder!.controller.hasPendingChanges("provinceOrTerritory")).toBe(false);
  });

  it("follows the data key while it is drafted", async () => {
    const element = await onNested();
    const key = one<HTMLInputElement>(element, 'input[data-prop="dataKey"]')!;
    key.value = "region";
    key.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    key.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
    await until(() => box(element).value === "applicant.region");
    expect(box(element).closest<HTMLElement>("[data-grow-text]")!.dataset.growText).toBe("applicant.region");
  });
});
