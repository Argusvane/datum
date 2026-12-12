import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/** The component rail (Add), the palette's insert-after, and the canvas's stepper. */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const rail = (element: DatumFormBuilderElement): HTMLElement =>
  shell(element).querySelector<HTMLElement>("[data-add-rail]")!;
const canvas = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-canvas")!.shadowRoot!;
const ids = (element: DatumFormBuilderElement): string[] =>
  (element.builder!.controller.treeView().slots[0]?.children ?? []).map((child) => child.id);

async function mount(definition: FormDefinition = sampleDefinition()): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition;
  document.body.append(element);
  await until(() => rail(element)?.querySelector("[data-rail-more]"));
  return element;
}

function withSteps(): FormDefinition {
  const definition = sampleDefinition();
  definition.root.children!.content!.push({
    id: "wizard",
    type: "steps",
    configuration: {},
    children: {
      content: [
        {
          id: "about",
          type: "step",
          configuration: { label: "About you" },
          children: { content: [{ id: "given", type: "text", configuration: { label: "Given name" } }] }
        },
        {
          id: "business",
          type: "step",
          configuration: { label: "Business details" },
          children: { content: [{ id: "legal", type: "text", configuration: { label: "Legal name" } }] }
        }
      ]
    }
  });
  return definition;
}

describe("component rail", () => {
  it("is one Add button, its word under its glyph, that opens the palette and shows only in Form", async () => {
    const element = await mount();
    const buttons = [...rail(element).querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons).toHaveLength(1);
    const add = (): HTMLButtonElement => rail(element).querySelector<HTMLButtonElement>("[data-rail-more]")!;
    // The visible word leads the name (label in name).
    expect(add().getAttribute("aria-label")).toBe("Add a component");
    expect(add().querySelector(".strip-label")!.textContent).toBe("Add");
    expect(add().getAttribute("draggable")).toBeNull();
    element.builder!.panel = undefined;
    add().click();
    expect(element.builder!.panel).toBe("components");
    expect(add().getAttribute("aria-pressed")).toBe("true");
    // A second press puts the palette away, as the strip's own items do.
    add().click();
    expect(element.builder!.panel).toBeUndefined();
    expect(add().getAttribute("aria-pressed")).toBe("false");
    add().click();
    element.builder!.setWorkspace("data");
    expect(rail(element).hidden).toBe(true);
    element.builder!.setWorkspace("form");
    expect(rail(element).hidden).toBe(false);
  });

  it("is not drawn when the palette panel is left out", async () => {
    const element = document.createElement("datum-form-builder");
    element.setAttribute("hidden-panels", "components");
    element.definition = sampleDefinition();
    document.body.append(element);
    await until(() => shell(element)?.querySelector("[data-add-rail]"));
    await until(() => element.builder!.controller.treeView().slots.length > 0);
    expect(rail(element).hidden).toBe(true);
    expect(rail(element).querySelector("button")).toBeNull();
  });

  it("makes the palette's click add after the selection too", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("country");
    element.builder!.panel = "components";
    const palette = shell(element).querySelector("datum-builder-toolbar")!.shadowRoot!;
    await until(() => palette.querySelector('[data-add-type="date"]'));
    palette.querySelector<HTMLButtonElement>('[data-add-type="date"]')!.click();
    expect(ids(element)[2]).toBe(controller.selectedComponentId());
  });
});

describe("canvas stepper", () => {
  it("is absent without steps", async () => {
    const element = await mount();
    expect(canvas(element).querySelector<HTMLElement>("[data-canvas-stepper]")!.hidden).toBe(true);
  });

  it("walks the steps of the form, saying which", async () => {
    const element = await mount(withSteps());
    const stepper = canvas(element).querySelector<HTMLElement>("[data-canvas-stepper]")!;
    await until(() => !stepper.hidden);
    const text = (): string => canvas(element).querySelector("[data-stepper-text]")!.textContent!;
    expect(text()).toBe("Step 1 of 2 · About you");
    const back = stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!;
    const next = stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!;
    expect(back.disabled).toBe(true);
    next.click();
    expect(text()).toBe("Step 2 of 2 · Business details");
    expect(next.disabled).toBe(true);
    const form = canvas(element).querySelector("datum-form-renderer[data-preview]")!.shadowRoot!;
    await until(
      () =>
        form.querySelector<HTMLElement>('[data-step-panel="business"]') &&
        !form.querySelector<HTMLElement>('[data-step-panel="business"]')!.hidden
    );
    expect(element.builder!.controller.selectedComponentId()).toBeUndefined();
  });
});
