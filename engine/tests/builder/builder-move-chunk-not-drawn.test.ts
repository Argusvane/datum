// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The first Move to… waits for its code. A dialog opened in a canvas that is not drawn (another
 * workspace is up) is modal with no box, and the page goes inert with nothing to answer: so no dialog
 * opens once the canvas has left the screen by the time the code arrives.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const text = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });
const form = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "A" },
  children: { content: ["a", "b", "c"].map(text) }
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

const canvasEl = (element: DatumBuilderElement): DatumBuilderCanvasElement =>
  element.shadowRoot!.querySelector(".canvas") as DatumBuilderCanvasElement;
const dialog = (element: DatumBuilderElement): HTMLElement | null =>
  canvasEl(element).shadowRoot!.querySelector<HTMLElement>("[data-move-prompt]");

describe("the first Move to… while its code loads, when the canvas leaves the screen", () => {
  it("opens no dialog in the canvas, and opens on the next ask once it is back", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: form(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    await until(() => canvasEl(element).shadowRoot?.querySelector('[data-selection-action="move"]'));
    element.controller.select("a");
    canvasEl(element).shadowRoot!.querySelector<HTMLElement>('[data-selection-action="move"]')!.click();
    canvasEl(element).style.display = "none";
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(dialog(element)).toBeNull();
    canvasEl(element).style.display = "";
    element.controller.select("a");
    canvasEl(element).shadowRoot!.querySelector<HTMLElement>('[data-selection-action="move"]')!.click();
    await until(() => dialog(element));
  });
});
