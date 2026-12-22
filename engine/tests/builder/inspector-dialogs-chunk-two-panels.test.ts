// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_FORM_PANEL_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The inspector and the Form panel are both on screen at desktop widths, and each opens the same
 * dialogs from the same lazy chunk. A dialog is modal, so only one is ever up on the page: presses
 * on both panels while the chunk loads open the latest one only, and once it is in, a dialog up on
 * one panel keeps the other from opening one. The chunk is held back here until the test lets it in.
 */

const chunk = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release() };
});

vi.mock("../../form-engine/builder/web-component/panels/inspector-dialogs.js", async (importOriginal) => {
  await chunk.arrived;
  return importOriginal();
});

defineBuilderPanels();

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "answer",
          type: "radio",
          configuration: {
            label: "Answer",
            options: [
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" }
            ]
          }
        }
      ]
    }
  }) as ComponentNode;

const dialogs = (root: ShadowRoot): HTMLDialogElement[] => [
  ...root.querySelectorAll<HTMLDialogElement>("dialog[data-options-dialog]")
];
const press = (root: ShadowRoot, selector: string): void => root.querySelector<HTMLElement>(selector)!.click();
/** Lets every promise and timer queued so far settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("the inspector's dialogs with the inspector and the Form panel both on screen", () => {
  it("opens one dialog on the page, the latest press's, and none beside one that is up", async () => {
    const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
    const inspector = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
    const formPanel = document.createElement(DATUM_BUILDER_FORM_PANEL_TAG) as DatumBuilderPropertiesElement;
    inspector.controller = controller;
    formPanel.controller = controller;
    document.body.append(inspector, formPanel);
    controller.select("answer");
    const inInspector = inspector.shadowRoot!;
    const inFormPanel = formPanel.shadowRoot!;

    // While the chunk loads: Edit options… in the inspector, then Edit messages… in the Form panel.
    press(inInspector, "[data-options-edit]");
    press(inFormPanel, "[data-messages-edit]");
    await settle();
    chunk.release();
    await vi.waitFor(() => expect(dialogs(inFormPanel)).toHaveLength(1), { timeout: 5000 });
    await settle();
    expect(dialogs(inFormPanel)[0]!.dataset.optionsKind).toBe("messages");
    expect(dialogs(inInspector)).toEqual([]);

    // The chunk is in: with the Form panel's dialog up, nothing opens in the inspector.
    press(inInspector, "[data-options-edit]");
    expect(dialogs(inInspector)).toEqual([]);
    await expect(inspector.editOptions("answer")).resolves.toBe(false);
    expect(dialogs(inInspector)).toEqual([]);

    // Closed, the inspector opens its own at once.
    press(inFormPanel, "[data-options-cancel]");
    expect(dialogs(inFormPanel)).toEqual([]);
    await expect(inspector.editOptions("answer")).resolves.toBe(true);
    expect(dialogs(inInspector)).toHaveLength(1);
    expect(dialogs(inInspector)[0]!.dataset.optionsKind).toBe("options");
  });
});
