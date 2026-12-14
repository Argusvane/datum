// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/builder-panels.js";
import type { BuilderMode } from "../../form-engine/builder/web-component/shell/builder-modes.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * In a mode whose inspector edits a form component (a journey's step), the canvas's Delete waits
 * behind the inspector's unsaved-edits prompt for that component. A host that removes the mode
 * while the prompt is up takes the Delete with it: answering the prompt afterwards settles the
 * draft and removes nothing from the removed mode's tree.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

async function until(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const text = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });
const tree = (ids: string[]): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "T" },
  children: { content: ids.map(text) }
});
const ids = (controller: BuilderController): string[] =>
  (controller.snapshot().children?.content ?? []).map((node) => node.id);
const canvasRoot = (element: DatumBuilderElement): ShadowRoot =>
  (element.shadowRoot!.querySelector(".canvas") as DatumBuilderCanvasElement).shadowRoot!;

describe("a canvas Delete held behind the inspected component's prompt when the host removes the mode", () => {
  it("removes nothing from the removed mode's tree when the prompt is answered", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: tree(["fullName"]), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    const designer = new BuilderController({
      initialRoot: tree(["x", "y"]),
      componentTypes: [{ type: "text", label: "Text" }]
    });
    const mode: BuilderMode = {
      id: "steps",
      label: "Steps",
      controller: designer,
      inspection: () => ({ controller: element.controller, componentId: "fullName" })
    } as BuilderMode;
    element.addMode(mode);
    element.setMode("steps");
    await until(() => element.mode === "steps");
    designer.select("x");
    await until(() => canvasRoot(element).querySelector('[data-selection-action="delete"]'));
    element.controller.setDraftProperty("fullName", "label", "Your name");
    canvasRoot(element).querySelector<HTMLElement>('[data-selection-action="delete"]')!.click();
    canvasRoot(element).querySelector<HTMLElement>("[data-confirm-delete]")!.click();
    // Held: the inspector asks about the form component's draft first.
    expect(element.controller.unsavedChangesPrompt()).toBeDefined();
    expect(ids(designer)).toEqual(["x", "y"]);
    element.removeMode("steps");
    element.controller.answerUnsavedChangesPrompt("discard");
    expect(ids(designer)).toEqual(["x", "y"]);
  });
});
