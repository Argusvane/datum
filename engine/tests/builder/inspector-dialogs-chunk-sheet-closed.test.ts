// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import { loadedDialogs } from "../../form-engine/builder/web-component/panels/inspector-dialogs-loader.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The phone's settings sheet closed while the dialog loaded leaves the inspector with no dialog state behind.
 * A dialog opened in a panel that is not drawn is modal with no box, and the page goes inert with
 * nothing to answer. The chunk is held back here until the test lets it in.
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
        },
        { id: "other", type: "text", configuration: { label: "Other" } }
      ]
    }
  }) as ComponentNode;

const newController = (): BuilderController =>
  new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

function panelIn(
  tag: string,
  controller: BuilderController,
  parent: HTMLElement = document.body
): DatumBuilderPropertiesElement {
  const panel = document.createElement(tag) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  parent.append(panel);
  return panel;
}

const dialogs = (root: ShadowRoot): HTMLDialogElement[] => [
  ...root.querySelectorAll<HTMLDialogElement>("dialog[data-options-dialog]")
];
/** Lets every promise and timer queued so far settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const landed = async (): Promise<void> => {
  chunk.release();
  await vi.waitFor(() => expect(loadedDialogs()).toBeDefined(), { timeout: 5000 });
  await settle();
};

describe("the inspector's dialogs when the chunk lands: sheet closed", () => {
  it("opens nothing in a phone sheet closed while the dialog loaded", async () => {
    const controller = newController();
    const sheet = document.createElement("div");
    document.body.append(sheet);
    const panel = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller, sheet);
    controller.select("answer");
    const asked = panel.editOptions("answer");
    sheet.hidden = true;
    await landed();
    await expect(asked).resolves.toBe(false);
    expect(dialogs(panel.shadowRoot!)).toEqual([]);
  });
});
