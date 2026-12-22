// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The first Move to… waits for its code. The canvas's own Delete question came up meanwhile: the
 * Move dialog does not open over it, and the question stays up to be answered. The chunk is held
 * back until the test lets it in.
 */

const chunk = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release() };
});

vi.mock("../../form-engine/builder/drag-drop/move-ui.js", async (importOriginal) => {
  await chunk.arrived;
  return importOriginal();
});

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
const action = (element: DatumBuilderElement, name: string): HTMLElement =>
  canvasEl(element).shadowRoot!.querySelector<HTMLElement>(`[data-selection-action="${name}"]`)!;

async function builderWithA(): Promise<DatumBuilderElement> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: form(), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  await until(() => action(element, "move"));
  element.controller.select("a");
  return element;
}

/** Lets the held chunk in and waits for what it does to settle. */
async function land(): Promise<void> {
  chunk.release();
  await import("../../form-engine/builder/drag-drop/move-ui.js");
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe("the first Move to… while its code loads, with the Delete question up", () => {
  it("opens no dialog over the question", async () => {
    const element = await builderWithA();
    action(element, "move").click();
    action(element, "delete").click();
    const question = (): Element | null =>
      canvasEl(element).shadowRoot!.querySelector("[data-canvas-prompt] dialog[open]");
    expect(question()).not.toBeNull();
    await land();
    expect(dialog(element)).toBeNull();
    expect(question()).not.toBeNull();
  });
});
