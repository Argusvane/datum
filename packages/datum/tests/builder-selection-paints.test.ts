import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * A selection is said twice by the controller (a `selection`, then a `select` change). The
 * inspector paints the new component once for both, and the Form panel, which edits the form
 * whatever is selected, paints nothing for it. Everything a selection or a held click-away does
 * change is still drawn: the unsaved-edits prompt and each of its answers, a delete question
 * left behind on another component, the new component itself, and the Form panel's own prompt
 * going when the selection moves under it.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

async function mount(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = sampleDefinition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspectorEl = (element: DatumFormBuilderElement): HTMLElement =>
  shell(element).querySelector<HTMLElement>("datum-builder-properties")!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot => inspectorEl(element).shadowRoot!;
const formPanelEl = (element: DatumFormBuilderElement): HTMLElement =>
  shell(element).querySelector<HTMLElement>("datum-builder-form-panel")!;
const formPanel = (element: DatumFormBuilderElement): ShadowRoot => formPanelEl(element).shadowRoot!;
const idShown = (root: ShadowRoot): string | undefined =>
  root.querySelector<HTMLInputElement>('input[data-prop="id"]')?.value;

/** Counts one panel's paints, by its own `render`. */
function countPaints(panel: HTMLElement): { count: () => number; restore: () => void } {
  const target = panel as unknown as { render: () => void };
  const original = target.render;
  let count = 0;
  target.render = function (this: unknown) {
    count += 1;
    return original.call(this);
  };
  return {
    count: () => count,
    restore: () => {
      delete (target as { render?: () => void }).render;
    }
  };
}

async function openFormPanel(element: DatumFormBuilderElement): Promise<void> {
  shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  await until(() => !formPanelEl(element).hidden && formPanel(element).querySelector('input[data-prop="title"]'));
}

function typeInto(box: HTMLInputElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

describe("what a selection paints", () => {
  it("paints the inspector once for each component selected, showing that component", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("fullName");
    await until(() => idShown(inspector(element)) === "fullName");
    const paints = countPaints(inspectorEl(element));
    try {
      for (const id of ["email", "subscribe", "country"]) {
        controller.select(id);
        expect(idShown(inspector(element))).toBe(id);
      }
      expect(paints.count()).toBe(3);
    } finally {
      paints.restore();
    }
  });

  it("paints nothing in the open Form panel when the selection moves, and the inspector once each time", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await openFormPanel(element);
    controller.select("fullName");
    await until(() => idShown(inspector(element)) === "fullName");
    const formMarkup = formPanel(element).innerHTML;
    const formPaints = countPaints(formPanelEl(element));
    const inspectorPaints = countPaints(inspectorEl(element));
    try {
      for (const id of ["email", "subscribe", "country"]) {
        controller.select(id);
        expect(idShown(inspector(element))).toBe(id);
      }
      expect(formPaints.count()).toBe(0);
      expect(inspectorPaints.count()).toBe(3);
      expect(formPanel(element).innerHTML).toBe(formMarkup);
    } finally {
      formPaints.restore();
      inspectorPaints.restore();
    }
  });
});

describe("what a selection still repaints", () => {
  it("draws the prompt a click-away is held behind, takes it away on Keep editing, and moves on with Discard", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("fullName");
    await until(() => idShown(inspector(element)) === "fullName");
    typeInto(inspector(element).querySelector<HTMLInputElement>('input[data-prop="label"]')!, "Changed name");
    expect(controller.hasPendingChanges("fullName")).toBe(true);

    expect(controller.requestSelect("email")).toBe(false);
    const prompt = inspector(element).querySelector<HTMLDialogElement>("dialog[data-unsaved-prompt]");
    expect(prompt?.hasAttribute("open")).toBe(true);

    prompt!.querySelector<HTMLButtonElement>("[data-unsaved-stay]")!.click();
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")).toBeNull();
    expect(controller.selectedComponentId()).toBe("fullName");
    expect(controller.hasPendingChanges("fullName")).toBe(true);

    expect(controller.requestSelect("email")).toBe(false);
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")?.hasAttribute("open")).toBe(true);
    inspector(element).querySelector<HTMLButtonElement>("dialog[data-unsaved-prompt] [data-unsaved-discard]")!.click();
    expect(controller.selectedComponentId()).toBe("email");
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")).toBeNull();
    expect(idShown(inspector(element))).toBe("email");
    expect(controller.hasPendingChanges("fullName")).toBe(false);
  });

  it("applies the draft from the prompt's Save and draws the component the click-away was for", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("fullName");
    await until(() => idShown(inspector(element)) === "fullName");
    typeInto(inspector(element).querySelector<HTMLInputElement>('input[data-prop="label"]')!, "Changed name");
    expect(controller.requestSelect("email")).toBe(false);
    inspector(element).querySelector<HTMLButtonElement>("dialog[data-unsaved-prompt] [data-unsaved-save]")!.click();
    expect(controller.selectedComponentId()).toBe("email");
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")).toBeNull();
    expect(idShown(inspector(element))).toBe("email");
    expect((controller.editedNode("fullName")?.configuration as Record<string, unknown> | undefined)?.label).toBe(
      "Changed name"
    );
  });

  it("leaves a delete question behind on the component it was asked on", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("email");
    await until(() => idShown(inspector(element)) === "email");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    expect(inspector(element).querySelector("dialog[data-delete-prompt]")).toBeTruthy();

    controller.select("subscribe");
    expect(idShown(inspector(element))).toBe("subscribe");
    expect(inspector(element).querySelector("dialog[data-delete-prompt]")).toBeNull();
    controller.select("email");
    expect(idShown(inspector(element))).toBe("email");
    expect(inspector(element).querySelector("dialog[data-delete-prompt]")).toBeNull();
    expect(controller.editedNode("email")).toBeDefined();
  });

  it("takes the Form panel's own prompt away when the selection moves under it", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await openFormPanel(element);
    typeInto(formPanel(element).querySelector<HTMLInputElement>('input[data-prop="title"]')!, "A new title");
    expect(controller.hasPendingChanges(controller.rootId())).toBe(true);

    expect(controller.requestPanelLeave(() => undefined)).toBe(false);
    expect(formPanel(element).querySelector("dialog[data-unsaved-prompt]")?.hasAttribute("open")).toBe(true);

    controller.select("email");
    expect(controller.unsavedChangesPrompt()).toBeUndefined();
    expect(formPanel(element).querySelector("dialog[data-unsaved-prompt]")).toBeNull();
    // The draft stays, with its footer.
    expect(controller.hasPendingChanges(controller.rootId())).toBe(true);
    expect(formPanel(element).querySelector("[data-not-applied]")).toBeTruthy();
    expect(idShown(inspector(element))).toBe("email");
  });
});
