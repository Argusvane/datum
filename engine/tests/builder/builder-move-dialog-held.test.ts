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
 * Move to... lists the places and positions of one form as it stood when the dialog opened. When
 * that form changes under it (the host loads another, another mode's controller takes the canvas,
 * a component is added or moved), the dialog closes: its Move never lands a component by a list
 * the form no longer matches.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const text = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });
const form = (title: string, ids: string[]): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title },
  children: { content: ids.map(text) }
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

const canvasRoot = (element: DatumBuilderElement): ShadowRoot =>
  (element.shadowRoot!.querySelector(".canvas") as DatumBuilderCanvasElement).shadowRoot!;
const dialog = (element: DatumBuilderElement): HTMLElement | null =>
  canvasRoot(element).querySelector<HTMLElement>("[data-move-prompt]");
const ids = (controller: BuilderController): string[] =>
  (controller.snapshot().children?.content ?? []).map((node) => node.id);

/** The builder on a form of a, b, c with Move to... open on "a", its position set to last. */
async function dialogOpen(): Promise<DatumBuilderElement> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: form("A", ["a", "b", "c"]), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  await until(() => canvasRoot(element)?.querySelector('[data-selection-action="move"]'));
  element.controller.select("a");
  canvasRoot(element).querySelector<HTMLElement>('[data-selection-action="move"]')!.click();
  await until(() => dialog(element));
  const position = canvasRoot(element).querySelector<HTMLSelectElement>("[data-move-position]")!;
  position.value = position.options[position.options.length - 1]!.value;
  position.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  return element;
}

const move = (element: DatumBuilderElement): void =>
  canvasRoot(element).querySelector<HTMLElement>("[data-move-confirm]")?.click();

describe("Move to... when the form under it changes", () => {
  it("closes when the host loads another form, and moves nothing in it", async () => {
    const element = await dialogOpen();
    element.options = {
      initialRoot: form("B", ["a", "x", "y", "z"]),
      componentTypes: [{ type: "text", label: "Text" }]
    };
    expect(dialog(element)).toBeNull();
    move(element);
    expect(ids(element.controller)).toEqual(["a", "x", "y", "z"]);
  });

  it("closes when a component is added to the place it lists", async () => {
    const element = await dialogOpen();
    element.controller.add("text", "root", "content");
    expect(dialog(element)).toBeNull();
    const before = ids(element.controller);
    move(element);
    expect(ids(element.controller)).toEqual(before);
  });

  it("closes when another mode's controller takes the canvas", async () => {
    const element = await dialogOpen();
    const other = new BuilderController({ initialRoot: form("Other", ["a", "b", "c"]) });
    element.addMode({ id: "other", label: "Other", controller: other });
    element.setMode("other");
    await until(() => element.mode === "other");
    expect(dialog(element)).toBeNull();
    expect(ids(other)).toEqual(["a", "b", "c"]);
  });

  it("stays for a change that leaves the places as they were, and its Move still moves", async () => {
    const element = await dialogOpen();
    element.controller.setProperty("root", "title", "Intake");
    expect(dialog(element)).not.toBeNull();
    move(element);
    expect(ids(element.controller)).toEqual(["b", "c", "a"]);
  });
});
