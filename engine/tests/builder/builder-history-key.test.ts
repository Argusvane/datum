// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_FORM_FIELDS_TAG,
  defineBuilderFormFields
} from "../../form-engine/builder/web-component/panels/builder-form-fields-panel.js";
import {
  DATUM_BUILDER_OUTLINE_TAG,
  defineBuilderOutline
} from "../../form-engine/builder/web-component/panels/builder-outline.js";
import { defineBuilderPanels } from "../../form-engine/builder/web-component/builder-panels.js";
import { historyKeyStep } from "../../form-engine/builder/web-component/shared/history-key.js";

defineBuilderPanels();
defineBuilderOutline();
defineBuilderFormFields();

afterEach(() => {
  document.body.innerHTML = "";
});

const press = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init });

describe("the step of the history a key press asks for", () => {
  it.each<[KeyboardEventInit, "undo" | "redo" | undefined]>([
    [{ key: "z", ctrlKey: true }, "undo"],
    [{ key: "z", metaKey: true }, "undo"],
    [{ key: "Z", metaKey: true, shiftKey: true }, "redo"],
    [{ key: "y", ctrlKey: true }, "redo"],
    [{ key: "Y", metaKey: true }, "redo"],
    [{ key: "z" }, undefined],
    [{ key: "y" }, undefined],
    [{ key: "x", ctrlKey: true }, undefined],
    [{ key: "z", ctrlKey: true, altKey: true }, undefined],
    [{ key: "z", ctrlKey: true, isComposing: true }, undefined]
  ])("%o: %s", (init, step) => {
    expect(historyKeyStep(press(init))).toBe(step);
  });

  it.each(["datum-builder-canvas", DATUM_BUILDER_OUTLINE_TAG, DATUM_BUILDER_FORM_FIELDS_TAG])(
    "undoes and redoes in %s",
    (tag) => {
      const controller = new BuilderController({
        initialRoot: {
          id: "root",
          type: "form",
          configuration: {},
          children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
        }
      });
      const panel = document.createElement(tag) as HTMLElement & { controller: BuilderController };
      panel.controller = controller;
      document.body.append(panel);
      controller.setProperty("name", "label", "Full name");
      const label = (): unknown => controller.getProperty("name", "label");
      const send = (init: KeyboardEventInit): void => {
        panel.shadowRoot!.querySelector("*")!.dispatchEvent(press(init));
      };

      send({ key: "z", ctrlKey: true });
      expect(label()).toBe("Name");
      send({ key: "y", ctrlKey: true });
      expect(label()).toBe("Full name");
      send({ key: "z", metaKey: true });
      expect(label()).toBe("Name");
      send({ key: "Z", metaKey: true, shiftKey: true });
      expect(label()).toBe("Full name");
    }
  );
});
