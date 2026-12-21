import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumBuilderElement, DatumFormBuilderElement } from "../src/builder.js";
import { BuilderController, type ComponentDefinition, type PropertyEditorField } from "@argusvane/datum-engine";
import type { DatumBuilderPrintElement } from "../../../engine/form-engine/builder/print/print-surface.js";
import {
  HIDDEN_VALUE_FIELD,
  PRINT_OPTION_FIELDS
} from "../../../engine/form-engine/registry/capabilities/field-capabilities.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * A select whose choices say what they do: the chosen one's sentence under the box, following the
 * choice in place and going back with a discard; every described choice listed under the help while
 * the "?" has it open, "Show all help" included; the filter finding the row by those words; and the
 * Print workspace's card drawing and following it as the inspector does.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

const says = (value: string): string =>
  (HIDDEN_VALUE_FIELD.choices ?? []).find((choice) => choice.value === value)!.description as string;

/** The sample form, with the email's When hidden stored as `stored` when one is given. */
async function mount(stored?: string): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  const definition = sampleDefinition();
  if (stored !== undefined) {
    const email = definition.root.children!.content!.find((node) => node.id === "email")!;
    email.configuration = { ...(email.configuration as Record<string, unknown>), hiddenValueBehavior: stored };
  }
  element.definition = definition;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
  element.builder!.controller.select(id);
  await until(() => {
    const name = inspector(element).querySelector("[data-inspector-title] strong")?.textContent;
    return name && element.builder!.controller.selectedComponentId() === id;
  });
  return inspector(element);
}

const whenHidden = (root: ParentNode): HTMLSelectElement =>
  root.querySelector<HTMLSelectElement>('select[data-prop="hiddenValueBehavior"]')!;
const lineOf = (select: HTMLSelectElement): HTMLElement =>
  select.closest(".property-row")!.querySelector<HTMLElement>(":scope > [data-choice-line]")!;
const describedBy = (control: Element): string[] =>
  (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id !== "");

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

/** The line shows `text` and the box is described by it first, or there is no line and no such id. */
function expectLine(select: HTMLSelectElement, text: string | undefined): void {
  const line = lineOf(select);
  if (text === undefined) {
    expect(line.hidden).toBe(true);
    expect(describedBy(select)).not.toContain(line.id);
    return;
  }
  expect(line.hidden).toBe(false);
  expect(line.textContent).toBe(text);
  expect(describedBy(select)[0]).toBe(line.id);
}

describe("the line under When hidden", () => {
  it("says what the shown choice does, and follows a choice in place without a repaint", async () => {
    const root = await select(await mount(), "email");
    const box = whenHidden(root);
    expect(box.value).toBe("exclude-from-submission");
    expectLine(box, says("exclude-from-submission"));
    choose(box, "retain");
    // The same box, so nothing was painted; its line says what the new choice does.
    expect(whenHidden(root)).toBe(box);
    expectLine(box, says("retain"));
    choose(box, "clear");
    expectLine(box, says("clear"));
  });

  it("goes back with the choice when the draft is discarded", async () => {
    const root = await select(await mount(), "email");
    choose(whenHidden(root), "retain");
    root.querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    const box = whenHidden(root);
    expect(box.value).toBe("exclude-from-submission");
    expectLine(box, says("exclude-from-submission"));
  });

  it("goes back to a stored choice that is not the first when the draft is discarded", async () => {
    const root = await select(await mount("clear"), "email");
    expect(whenHidden(root).value).toBe("clear");
    expectLine(whenHidden(root), says("clear"));
    choose(whenHidden(root), "exclude-from-submission");
    expectLine(whenHidden(root), says("exclude-from-submission"));
    root.querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    const box = whenHidden(root);
    expect(box.value).toBe("clear");
    expectLine(box, says("clear"));
  });

  it("keeps the choice applied, goes back with an undo, and is the next component's own", async () => {
    const element = await mount();
    const root = await select(element, "email");
    choose(whenHidden(root), "retain");
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(
      () =>
        (
          element.definition.root.children!.content!.find((node) => node.id === "email")!.configuration as Record<
            string,
            unknown
          >
        ).hiddenValueBehavior === "retain"
    );
    expectLine(whenHidden(root), says("retain"));
    element.builder!.controller.undo();
    await until(() => whenHidden(inspector(element)).value === "exclude-from-submission");
    expectLine(whenHidden(inspector(element)), says("exclude-from-submission"));
    element.builder!.controller.redo();
    await until(() => whenHidden(inspector(element)).value === "retain");
    // Another component: its own stored choice, here none, so the default's sentence.
    const other = await select(element, "country");
    expectLine(whenHidden(other), says("exclude-from-submission"));
  });

  it("lists every choice's sentence under the help when the ? is open, outside what the box is described by", async () => {
    const root = await select(await mount(), "email");
    const toggle = root.querySelector<HTMLButtonElement>('[data-help-toggle="hiddenValueBehavior"]')!;
    const opened = root.querySelector<HTMLElement>(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
    expect(opened.hidden).toBe(true);
    toggle.click();
    const after = root.querySelector<HTMLElement>(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
    expect(after.hidden).toBe(false);
    const list = after.querySelector("[data-choice-list]")!;
    expect([...list.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "Leave the answer out (default)",
      "Keep and send the answer",
      "Send it empty"
    ]);
    expect([...list.querySelectorAll("dd")].map((text) => text.textContent)).toEqual([
      says("exclude-from-submission"),
      says("retain"),
      says("clear")
    ]);
    const box = whenHidden(root);
    for (const id of describedBy(box)) {
      expect(root.getElementById(id)!.contains(list)).toBe(false);
    }
  });

  it("is found by the filter by a word only a choice says, with its help open", async () => {
    const root = await select(await mount(), "email");
    const filter = root.querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.value = "server needs";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => {
      const row = root.querySelector('select[data-prop="hiddenValueBehavior"]')?.closest<HTMLElement>(".property-row");
      return row && !row.hidden;
    });
    const toggle = root.querySelector<HTMLButtonElement>('[data-help-toggle="hiddenValueBehavior"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("a select whose choices alone say what they do", () => {
  const tone: PropertyEditorField = {
    id: "tone",
    type: "select",
    propertyPath: "tone",
    label: "Tone",
    choices: [
      { value: "", label: "Plain" },
      { value: "warm", label: "Warm", description: "Reds and yellows." },
      { value: "cool", label: "Cool" }
    ]
  };
  const texts = Array.from({ length: 8 }, (_, index): PropertyEditorField => ({
    id: `t${index}`,
    type: "text",
    propertyPath: `t${index}`,
    label: `Text ${index}`
  }));
  const definitions = (withTone: boolean): ComponentDefinition[] => [
    {
      type: "swatches",
      version: "1.0.0",
      createDefault: () => ({ id: "swatches", type: "swatches", configuration: {}, children: { items: [] } }),
      capabilities: [],
      children: { slots: [{ id: "items", multiple: true, allowedTypes: ["swatch"] }] },
      propertyEditor: { mode: "replace", fields: [] }
    },
    {
      type: "swatch",
      version: "1.0.0",
      createDefault: () => ({ id: "swatch", type: "swatch", configuration: {} }),
      capabilities: [],
      propertyEditor: { mode: "replace", fields: withTone ? [...texts, tone] : [...texts, { ...tone, choices: [] }] }
    }
  ];

  async function mountSwatches(withTone: boolean): Promise<() => ShadowRoot> {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = {
      initialRoot: { id: "root", type: "form", configuration: { title: "Sample" }, children: { content: [] } }
    };
    document.body.append(element);
    await until(() => element.shadowRoot?.querySelector("datum-builder-properties"));
    const controller = new BuilderController({
      initialRoot: {
        id: "swatches",
        type: "swatches",
        configuration: {},
        children: { items: [{ id: "s1", type: "swatch", configuration: {} }] }
      },
      componentDefinitions: definitions(withTone),
      idRow: () => ({ mode: "hidden" })
    });
    element.addMode({ id: "swatches", label: "Swatches", controller });
    element.setMode("swatches");
    await until(() => element.mode === "swatches");
    controller.select("s1");
    const root = (): ShadowRoot => element.shadowRoot!.querySelector("datum-builder-properties")!.shadowRoot!;
    await until(() => root().querySelector('[data-prop="t0"]'));
    return root;
  }

  it("has a ? that Show all help counts and opens, and lists only the choices that say something", async () => {
    const root = await mountSwatches(true);
    const toggle = root().querySelector<HTMLButtonElement>('[data-help-toggle="tone"]')!;
    expect(toggle).not.toBeNull();
    // Nothing else on the component has help: the choices are why Show all help is offered.
    expect(root().querySelectorAll(".inspector-body [data-help-toggle]")).toHaveLength(1);
    root().querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    root().querySelector<HTMLButtonElement>("[data-inspector-all-help]")!.click();
    const opened = root().querySelector<HTMLElement>(
      `[id="${root().querySelector('[data-help-toggle="tone"]')!.getAttribute("aria-controls")}"]`
    )!;
    expect(opened.hidden).toBe(false);
    expect([...opened.querySelectorAll("[data-choice-list] dt")].map((term) => term.textContent)).toEqual(["Warm"]);
    // Plain, chosen, says nothing: no line and no description.
    const box = root().querySelector<HTMLSelectElement>('select[data-prop="tone"]')!;
    expect(lineOf(box).hidden).toBe(true);
    expect(box.hasAttribute("aria-describedby")).toBe(false);
    choose(box, "warm");
    expectLine(box, "Reds and yellows.");
  });

  it("offers no Show all help when the choices say nothing either", async () => {
    const root = await mountSwatches(false);
    root().querySelector<HTMLButtonElement>("[data-inspector-more]")?.click();
    expect(root().querySelector("[data-inspector-all-help]")).toBeNull();
  });
});

describe("the Print workspace's card", () => {
  const surfaceOf = (element: DatumFormBuilderElement): DatumBuilderPrintElement | null =>
    element.builder!.shadowRoot!.querySelector("datum-builder-print") as DatumBuilderPrintElement | null;

  it("draws the line under a select of On paper, follows a choice and goes back with an undo", async () => {
    const field = PRINT_OPTION_FIELDS.find((entry) => entry.propertyPath === "print.show")!;
    const declared = field.choices;
    // A sentence for each of the card's choices, for this test alone.
    (field as { choices?: PropertyEditorField["choices"] }).choices = (declared ?? []).map((choice) => ({
      ...choice,
      description: `Says ${choice.value || "screen"}.`
    }));
    try {
      const element = document.createElement("datum-form-builder");
      element.setAttribute("features", "-pdf");
      element.definition = sampleDefinition();
      document.body.append(element);
      await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
      element.builder!.setWorkspace("print");
      await until(() => surfaceOf(element)?.shadowRoot?.querySelector("[data-print-settings] h2"));
      const root = surfaceOf(element)!.shadowRoot!;
      root.querySelector<HTMLSelectElement>("select[data-print-pick]")!.value = "email";
      root
        .querySelector<HTMLSelectElement>("select[data-print-pick]")!
        .dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      await until(() => root.querySelector('select[data-prop="print.show"]'));
      const show = (): HTMLSelectElement => root.querySelector<HTMLSelectElement>('select[data-prop="print.show"]')!;
      expectLine(show(), "Says screen.");
      choose(show(), "always");
      expectLine(show(), "Says always.");
      expect(
        (
          element.definition.root.children!.content!.find((node) => node.id === "email")!.configuration as {
            print?: { show?: string };
          }
        ).print?.show
      ).toBe("always");
      element.builder!.controller.undo();
      await until(() => show().value === "");
      expectLine(show(), "Says screen.");
      // The ? opens the help and the list together.
      const toggle = root.querySelector<HTMLButtonElement>('[data-help-toggle="print.show"]')!;
      toggle.click();
      const opened = root.querySelector<HTMLElement>(
        `[id="${root.querySelector('[data-help-toggle="print.show"]')!.getAttribute("aria-controls")}"]`
      )!;
      expect(opened.hidden).toBe(false);
      expect(opened.querySelectorAll("[data-choice-list] dd")).toHaveLength(3);
    } finally {
      (field as { choices?: PropertyEditorField["choices"] }).choices = declared;
    }
  });
});
