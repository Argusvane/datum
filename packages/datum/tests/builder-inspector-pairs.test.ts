import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import { BuilderController, type ComponentNode, type FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { standardComponentDefinitions, standardComponentTypes } from "../src/standard-components.js";
import { SETTING_PAIRS } from "../../../engine/form-engine/builder/property-editor/setting-pairs-model.js";
import { pdfComponentDefinitions } from "../../../engine/form-engine/render/pdf/pdf-components.js";
import { pdfTemplateComponentDefinitions } from "../../../engine/form-engine/render/pdf/pdf-template-components.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * Two short settings that go together share a row in the inspector: Min length and Max length,
 * Prefix and Suffix, Keyboard and Spell check, a Number's Minimum and Maximum, a data grid's
 * Minimum and Maximum rows, an image's Width and Height. Each keeps its own label, "?", help, problem
 * and the line under a select, under its own box; the first comes first in the markup. A search or
 * "Show set only" that lists one of the two draws it alone, and both together as a pair.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

/** The sample form with a Number, a data grid and an image after its fields. */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push(
    { id: "age", type: "number", configuration: { label: "Age" } } as ComponentNode,
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Items" },
      collection: {},
      children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
    } as ComponentNode,
    { id: "logo", type: "image", configuration: { src: "logo.png", alt: "Logo" } } as ComponentNode
  );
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

async function select(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
  element.builder!.controller.select(id);
  await until(
    () =>
      inspector(element).querySelector("[data-inspector-title] strong") !== null &&
      inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id
  );
  return inspector(element);
}

/** Each pair the body draws: the setting each of its rows edits, in order, and how wide it must be to share its row. */
function pairs(root: ParentNode): Array<{ paths: string[]; fit: string | null }> {
  return [...root.querySelectorAll<HTMLElement>(".inspector-body .property-pair")].map((pair) => ({
    paths: [...pair.children].map((row) => {
      expect(row.classList.contains("property-row")).toBe(true);
      return row.querySelector("[data-prop]")!.getAttribute("data-prop")!;
    }),
    fit: pair.getAttribute("data-pair-fit")
  }));
}

const rowOf = (root: ShadowRoot, path: string): HTMLElement =>
  root.querySelector<HTMLElement>(`[data-prop="${path}"]`)!.closest<HTMLElement>(".property-row")!;

function type(box: HTMLInputElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function filterBy(root: ShadowRoot, text: string): void {
  const filter = root.querySelector<HTMLInputElement>("[data-property-filter]")!;
  filter.value = text;
  filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

describe("the pairs", () => {
  it("are each two settings some type draws next to each other, the first first", () => {
    const controller = new BuilderController({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
      componentTypes: standardComponentTypes(),
      componentDefinitions: standardComponentDefinitions()
    });
    for (const entry of standardComponentTypes()) {
      controller.add(entry.type);
    }
    const nodes = [controller.snapshot(), ...controller.snapshot().children!.content!];
    // Each section's settings in order: the standard types' as drawn, and the PDF layouts' as declared.
    const runs = [
      ...nodes.flatMap((node) =>
        (controller.inspectorModel(node.id)?.sections ?? []).map((section) =>
          section.fields.map((field) => field.propertyPath)
        )
      ),
      ...[...pdfComponentDefinitions(), ...pdfTemplateComponentDefinitions()].map((definition) =>
        (definition.propertyEditor?.fields ?? []).map((field) => field.propertyPath)
      )
    ];
    for (const pair of SETTING_PAIRS) {
      const next = runs.some((paths) =>
        paths.some((path, index) => path === pair.start && paths[index + 1] === pair.end)
      );
      expect(next, `${pair.start} then ${pair.end}`).toBe(true);
    }
  });
});

describe("a Text field's panel", () => {
  it("draws Prefix and Suffix, Min length and Max length, Keyboard and Spell check each on one row, and the rest alone", async () => {
    const root = await select(await mount(), "fullName");
    expect(pairs(root)).toEqual([
      { paths: ["prefix", "suffix"], fit: "narrow" },
      { paths: ["minLength", "maxLength"], fit: "narrow" },
      { paths: ["inputmode", "spellcheck"], fit: "wide" }
    ]);
    // Each pair sits in its own section, among its other rows, where the two were.
    const validation = root.querySelector('details[data-inspector-section="validation"] .inspector-section-body')!;
    const order = [...validation.children].map((child) =>
      child.matches(".property-pair")
        ? "pair"
        : (child.querySelector("[data-prop]")?.getAttribute("data-prop") ?? child.className)
    );
    expect(order.slice(0, 3)).toEqual(["required", "pair", "characterCount"]);
    // The first is first in the markup, so Tab and a screen reader take it first.
    const boxes = [...root.querySelectorAll<HTMLElement>(".inspector-body [data-prop]")].map((box) => box.dataset.prop);
    expect(boxes.indexOf("minLength") + 1).toBe(boxes.indexOf("maxLength"));
    expect(boxes.indexOf("inputmode") + 1).toBe(boxes.indexOf("spellcheck"));
  });

  it('keeps each one\'s label, "?" and help under its own box, and opens only the help asked for', async () => {
    const root = await select(await mount(), "fullName");
    for (const path of ["minLength", "maxLength"]) {
      const row = rowOf(root, path);
      const toggle = row.querySelector<HTMLButtonElement>(`[data-help-toggle="${path}"]`)!;
      expect(row.querySelector(`label[for="${row.querySelector("[data-prop]")!.id}"]`)).not.toBeNull();
      expect(row.querySelector(`#${toggle.getAttribute("aria-controls")}`)).not.toBeNull();
    }
    rowOf(root, "maxLength").querySelector<HTMLButtonElement>('[data-help-toggle="maxLength"]')!.click();
    const right = rowOf(root, "maxLength");
    expect(right.querySelector('[data-help-toggle="maxLength"]')!.getAttribute("aria-expanded")).toBe("true");
    expect(right.querySelector<HTMLElement>(".property-help")!.hidden).toBe(false);
    const left = rowOf(root, "minLength");
    expect(left.querySelector('[data-help-toggle="minLength"]')!.getAttribute("aria-expanded")).toBe("false");
    expect(left.querySelector<HTMLElement>(".property-help")!.hidden).toBe(true);
  });

  it("describes each box by its own help and choice line, and by nothing of its partner's", async () => {
    const root = await select(await mount(), "fullName");
    // A Keyboard choice that says what it does, so its line is drawn and describes its box.
    const keyboard = root.querySelector<HTMLSelectElement>('select[data-prop="inputmode"]')!;
    keyboard.value = "email";
    keyboard.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    expect(rowOf(root, "inputmode").querySelector<HTMLElement>(":scope > [data-choice-line]")!.hidden).toBe(false);
    for (const [path, partner] of [
      ["minLength", "maxLength"],
      ["maxLength", "minLength"],
      ["inputmode", "spellcheck"],
      ["spellcheck", "inputmode"]
    ] as const) {
      const row = rowOf(root, path);
      const box = row.querySelector<HTMLElement>("[data-prop]")!;
      const ids = (box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id !== "");
      expect(ids, path).not.toEqual([]);
      // Every id it is described by is drawn in its own row.
      for (const id of ids) {
        expect(row.querySelector(`#${id}`), `${path} described by ${id}`).not.toBeNull();
      }
      const help = row.querySelector<HTMLElement>(".property-help")!;
      expect(ids, path).toContain(help.id);
      const line = row.querySelector<HTMLElement>(":scope > [data-choice-line]");
      if (line && !line.hidden) {
        expect(ids, path).toContain(line.id);
      }
      const theirs = [...rowOf(root, partner).querySelectorAll("[id]")].map((element) => element.id);
      expect(
        ids.filter((id) => theirs.includes(id)),
        `${path} described by ${partner}'s`
      ).toEqual([]);
    }
  });

  it("draws a problem under the box it is about, and the footer's way goes to that box", async () => {
    const element = await mount();
    const root = await select(element, "fullName");
    type(root.querySelector<HTMLInputElement>('input[data-prop="minLength"]')!, "9");
    type(root.querySelector<HTMLInputElement>('input[data-prop="maxLength"]')!, "3");
    await until(() => root.querySelector(".inspector-body .field-error"));
    const message = root.querySelector<HTMLElement>(".inspector-body .field-error")!;
    const row = message.closest<HTMLElement>(".property-row")!;
    expect(row.parentElement!.matches(".property-pair")).toBe(true);
    const box = row.querySelector<HTMLInputElement>("[data-prop]")!;
    expect((box.getAttribute("aria-describedby") ?? "").split(" ")).toContain(message.id);
    expect(pairs(root)[1]!.paths).toEqual(["minLength", "maxLength"]);
    root.querySelector<HTMLButtonElement>("[data-inspector-problems], [data-problem-go]")!.click();
    expect(root.activeElement?.closest(".property-pair")).toBe(row.parentElement);
  });

  it("follows Keyboard's choice in the line under its own box, and puts it back on Discard", async () => {
    const root = await select(await mount(), "fullName");
    const keyboard = root.querySelector<HTMLSelectElement>('select[data-prop="inputmode"]')!;
    const line = rowOf(root, "inputmode").querySelector<HTMLElement>(":scope > [data-choice-line]")!;
    const before = line.textContent;
    keyboard.value = "email";
    keyboard.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe(keyboard.selectedOptions[0]!.dataset.says);
    expect(line.textContent).not.toBe(before);
    root.querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    const painted = root.querySelector<HTMLSelectElement>('select[data-prop="inputmode"]')!;
    expect(painted.value).not.toBe("email");
    expect(rowOf(root, "inputmode").querySelector(":scope > [data-choice-line]")!.textContent).toBe(before);
    expect(painted.closest(".property-pair")).not.toBeNull();
  });
});

describe("the other types' pairs", () => {
  it("draws a Number's Minimum and Maximum, a data grid's Minimum and Maximum rows, an image's Width and Height", async () => {
    const element = await mount();
    expect(pairs(await select(element, "age")).map((pair) => pair.paths)).toContainEqual(["min", "max"]);
    const grid = await select(element, "items");
    expect(pairs(grid).map((pair) => pair.paths)).toEqual([["minRows", "maxRows"]]);
    // Rows to start with stays a row of its own, after the pair.
    expect(rowOf(grid, "initialRows").parentElement!.matches(".property-pair")).toBe(false);
    expect(pairs(await select(element, "logo")).map((pair) => pair.paths)).toEqual([["width", "height"]]);
  });
});

describe("a search and Show set only", () => {
  it("draw one of a pair alone when only it is listed, and the two as a pair when both are", async () => {
    const root = await select(await mount(), "fullName");
    filterBy(root, "spell");
    await until(() => root.querySelector(".inspector-found [data-prop='spellcheck']"));
    expect(pairs(root)).toEqual([]);
    expect(root.querySelector(".inspector-found [data-prop='inputmode']")).toBeNull();
    filterBy(root, "length");
    await until(() => root.querySelector(".inspector-found [data-prop='minLength']"));
    expect(pairs(root)).toEqual([{ paths: ["minLength", "maxLength"], fit: "narrow" }]);
  });

  it("list a set Max length alone, and Min length beside it once that is set too", async () => {
    const root = await select(await mount(), "fullName");
    type(root.querySelector<HTMLInputElement>('input[data-prop="maxLength"]')!, "40");
    root.querySelector<HTMLButtonElement>("[data-inspector-set-only]")!.click();
    await until(() => root.querySelector(".inspector-found [data-prop='maxLength']"));
    expect(root.querySelector(".inspector-found [data-prop='minLength']")).toBeNull();
    expect(pairs(root)).toEqual([]);
    root.querySelector<HTMLButtonElement>("[data-inspector-set-only]")!.click();
    await until(() => !root.querySelector(".inspector-found"));
    type(root.querySelector<HTMLInputElement>('input[data-prop="minLength"]')!, "2");
    root.querySelector<HTMLButtonElement>("[data-inspector-set-only]")!.click();
    await until(() => root.querySelector(".inspector-found [data-prop='minLength']"));
    expect(pairs(root)).toEqual([{ paths: ["minLength", "maxLength"], fit: "narrow" }]);
  });
});
