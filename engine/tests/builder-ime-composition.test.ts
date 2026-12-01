// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../form-engine/builder/controller/builder-controller.js";
import { DATUM_BUILDER_CHROME_PANEL_TAG, defineBuilderChromePanel, type DatumBuilderChromePanelElement } from "../form-engine/builder/web-component/builder-chrome-panel.js";
import { DATUM_BUILDER_PROPERTIES_TAG, defineBuilderPanels, type DatumBuilderPropertiesElement } from "../form-engine/builder/web-component/builder-panels.js";
import { defineDatumBuilderElement, type DatumBuilderElement } from "../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "./fixtures/agent-builder-definitions.js";
import { languagesController } from "./fixtures/builder-languages.js";

/*
 * Enter and Escape typed through an input method (Japanese, Chinese, Korean) pick a candidate
 * or cancel the composition: they are the input method's, never a box's Apply or Discard. A
 * composing key comes with `isComposing`, or (Safari's Enter that ends one) with keyCode 229.
 */

defineBuilderPanels();
defineBuilderChromePanel();
defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
  }) as ComponentNode;

function type(box: HTMLInputElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** The composing keys: one marked `isComposing`, and Safari's, which carries keyCode 229 instead. */
const composing: Array<[string, (key: string) => KeyboardEvent]> = [
  ["isComposing", (key) => new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, composed: true, cancelable: true })],
  ["keyCode 229", (key) => new KeyboardEvent("keydown", { key, keyCode: 229, bubbles: true, composed: true, cancelable: true } as KeyboardEventInit)]
];

const press = (key: string): KeyboardEvent => new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });

function inspector(): { controller: BuilderController; root: ShadowRoot } {
  const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  document.body.append(panel);
  controller.select("fullName");
  return { controller, root: panel.shadowRoot! };
}

const labelOf = (controller: BuilderController): unknown => controller.getProperty("fullName", "label");

describe("the inspector while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`leaves the draft pending on Enter (${how}), and applies it on the Enter after`, () => {
      const { controller, root } = inspector();
      const box = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
      type(box, "氏名");
      const event = compose("Enter");
      box.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(controller.hasPendingChanges("fullName")).toBe(true);
      expect(labelOf(controller)).toBe("Full name");
      root.querySelector<HTMLInputElement>('[data-prop="label"]')!.dispatchEvent(press("Enter"));
      expect(controller.hasPendingChanges("fullName")).toBe(false);
      expect(labelOf(controller)).toBe("氏名");
    });

    it(`keeps the draft on Escape (${how})`, () => {
      const { controller, root } = inspector();
      const box = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
      type(box, "氏名");
      box.dispatchEvent(compose("Escape"));
      expect(controller.hasPendingChanges("fullName")).toBe(true);
      expect(controller.draftProperty("fullName", "label")).toBe("氏名");
    });

    it(`adds no row from the options editor's add row on Enter, nor closes it on Escape (${how})`, () => {
      const { root } = inspector();
      root.querySelector<HTMLElement>("[data-messages-edit]")!.click();
      const code = root.querySelector<HTMLInputElement>('[data-options-new="value"]')!;
      type(code, "custom.taken");
      const message = root.querySelector<HTMLInputElement>('[data-options-new="label"]')!;
      type(message, "使用済み");
      const rows = root.querySelectorAll("[data-options-row]").length;
      message.dispatchEvent(compose("Enter"));
      expect(root.querySelectorAll("[data-options-row]").length).toBe(rows);
      expect(root.querySelector<HTMLInputElement>('[data-options-new="label"]')?.value).toBe("使用済み");
      root.querySelector<HTMLInputElement>('[data-options-new="label"]')!.dispatchEvent(compose("Escape"));
      expect(root.querySelector("[data-options-apply]")).not.toBeNull();
    });
  }
});

describe("Header & footer while text is composed", () => {
  function chrome(): { controller: BuilderController; box: HTMLInputElement } {
    const controller = languagesController();
    const panel = document.createElement(DATUM_BUILDER_CHROME_PANEL_TAG) as DatumBuilderChromePanelElement;
    panel.controller = controller;
    document.body.append(panel);
    const box = panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="text"][data-chrome-row]')!;
    return { controller, box };
  }

  for (const [how, compose] of composing) {
    it(`neither applies on Enter nor discards on Escape (${how})`, () => {
      const { controller, box } = chrome();
      type(box, "ようこそ");
      const root = controller.rootId();
      expect(controller.hasPendingChanges(root)).toBe(true);
      box.dispatchEvent(compose("Enter"));
      expect(controller.hasPendingChanges(root)).toBe(true);
      box.dispatchEvent(compose("Escape"));
      expect(controller.hasPendingChanges(root)).toBe(true);
    });
  }
});

describe("the document rename box while text is composed", () => {
  async function renaming(): Promise<{ element: DatumBuilderElement; renamed: string[]; box: () => HTMLInputElement | null }> {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: form(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    const renamed: string[] = [];
    let label = "Receipt";
    element.addMode({
      id: "docs",
      label: "Docs",
      controller: new BuilderController({ initialRoot: form() }),
      documents: {
        list: () => [{ id: "a", label }],
        selectedId: () => "a",
        select: () => undefined,
        rename: (_id: string, name: string) => {
          renamed.push(name);
          label = name;
        },
        subscribe: () => () => undefined
      }
    });
    element.setMode("docs");
    for (let i = 0; i < 50 && element.mode !== "docs"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const box = (): HTMLInputElement | null => element.shadowRoot!.querySelector<HTMLInputElement>("[data-document-rename]");
    element.shadowRoot!.querySelector<HTMLElement>("[data-document-menu]")!.click();
    element.shadowRoot!.querySelector<HTMLElement>('[data-document-action="rename"]')!.click();
    return { element, renamed, box };
  }

  for (const [how, compose] of composing) {
    it(`neither commits on Enter nor cancels on Escape (${how})`, async () => {
      const { renamed, box } = await renaming();
      expect(box()).not.toBeNull();
      type(box()!, "領収書");
      box()!.dispatchEvent(compose("Enter"));
      expect(renamed).toEqual([]);
      expect(box()?.value).toBe("領収書");
      box()!.dispatchEvent(compose("Escape"));
      expect(box()?.value).toBe("領収書");
      box()!.dispatchEvent(press("Enter"));
      expect(renamed).toEqual(["領収書"]);
    });
  }
});
