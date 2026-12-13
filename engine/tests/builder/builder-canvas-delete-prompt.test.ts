// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The canvas's Delete prompt names one component of one form. When the form under it changes
 * (the host loads another, another mode's controller takes the canvas, an Undo, the component
 * renamed or gone), the prompt goes: its Delete never removes whatever now has that id.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const formA = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "A" },
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
});

const formB = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "B" },
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "other", type: "text", configuration: { label: "Other" } }
    ]
  }
});

async function until(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  for (;;) {
    if (check()) {
      return;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const canvasRoot = (element: DatumBuilderElement): ShadowRoot =>
  (element.shadowRoot!.querySelector(".canvas") as DatumBuilderCanvasElement).shadowRoot!;

const ids = (controller: BuilderController): string[] =>
  (controller.snapshot().children?.content ?? []).map((node) => node.id);

/** The builder on form A with the Delete prompt up for its "name". */
async function promptOpen(): Promise<DatumBuilderElement> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formA(), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  await until(() => canvasRoot(element)?.querySelector('[data-selection-action="delete"]'));
  element.controller.select("name");
  canvasRoot(element).querySelector<HTMLElement>('[data-selection-action="delete"]')!.click();
  expect(canvasRoot(element).querySelector("[data-confirm-delete]")).not.toBeNull();
  return element;
}

const confirmButton = (element: DatumBuilderElement): HTMLElement | null =>
  canvasRoot(element).querySelector<HTMLElement>("[data-confirm-delete]");

describe("the canvas's Delete prompt when the form under it changes", () => {
  it("goes when the host loads another form, and deletes nothing of it", async () => {
    const element = await promptOpen();
    element.options = { initialRoot: formB(), componentTypes: [{ type: "text", label: "Text" }] };
    confirmButton(element)?.click();
    expect(confirmButton(element)).toBeNull();
    expect(ids(element.controller)).toEqual(["name", "other"]);
  });

  it("goes when another mode's controller takes the canvas", async () => {
    const element = await promptOpen();
    const other = new BuilderController({ initialRoot: formB() });
    element.addMode({ id: "other", label: "Other", controller: other });
    element.setMode("other");
    await until(() => element.mode === "other");
    confirmButton(element)?.click();
    expect(confirmButton(element)).toBeNull();
    expect(ids(other)).toEqual(["name", "other"]);
    expect(ids(element.controller)).toEqual(["name"]);
  });

  it("goes when the component it names is changed or removed under it", async () => {
    const element = await promptOpen();
    element.controller.setProperty("name", "label", "Full name");
    expect(confirmButton(element)).toBeNull();

    canvasRoot(element).querySelector<HTMLElement>('[data-selection-action="delete"]')!.click();
    expect(confirmButton(element)).not.toBeNull();
    element.controller.removeComponents(["name"]);
    expect(confirmButton(element)).toBeNull();
  });

  it("stays for a change that leaves what it names as it was, and its Delete still deletes", async () => {
    const element = await promptOpen();
    element.controller.setProperty("root", "title", "Intake");
    expect(confirmButton(element)).not.toBeNull();
    confirmButton(element)!.click();
    expect(ids(element.controller)).toEqual([]);
  });

  it("leaves Ctrl+Z inside the dialog alone: the form under it does not step back", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: formB(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    await until(() => canvasRoot(element)?.querySelector('[data-selection-action="delete"]'));
    element.controller.setProperty("other", "label", "Changed");
    element.controller.select("name");
    canvasRoot(element).querySelector<HTMLElement>('[data-selection-action="delete"]')!.click();
    const cancel = canvasRoot(element).querySelector<HTMLElement>("[data-confirm-cancel]")!;
    cancel.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true, cancelable: true })
    );
    expect(element.controller.getProperty("other", "label")).toBe("Changed");
    expect(confirmButton(element)).not.toBeNull();
  });
});
