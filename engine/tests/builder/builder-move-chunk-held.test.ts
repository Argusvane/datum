// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The first Move to… waits for its code. Asked of the canvas as it stood: once Try it is on, or
 * the selection has moved, by the time the code arrives, no dialog opens.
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

describe("the first Move to… while its code loads", () => {
  it("opens no dialog over Try it turned on meanwhile, and opens on the next ask", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: form(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    await until(() => canvasEl(element).shadowRoot?.querySelector('[data-selection-action="move"]'));
    element.controller.select("a");
    canvasEl(element).shadowRoot!.querySelector<HTMLElement>('[data-selection-action="move"]')!.click();
    canvasEl(element).previewing = true;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(dialog(element)).toBeNull();
    canvasEl(element).previewing = false;
    element.controller.select("a");
    canvasEl(element).shadowRoot!.querySelector<HTMLElement>('[data-selection-action="move"]')!.click();
    await until(() => dialog(element));
  });
});
