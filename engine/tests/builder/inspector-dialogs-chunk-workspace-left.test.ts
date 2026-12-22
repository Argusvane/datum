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
 * A press made while the chunk loads opens nothing if the inspector's workspace was left before it landed, and opens on the next press once the workspace is back.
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
const press = (root: ShadowRoot, selector: string): void => root.querySelector<HTMLElement>(selector)!.click();
/** Lets every promise and timer queued so far settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const landed = async (): Promise<void> => {
  chunk.release();
  await vi.waitFor(() => expect(loadedDialogs()).toBeDefined(), { timeout: 5000 });
  await settle();
};

describe("the inspector's dialogs when the chunk lands: workspace left", () => {
  it("opens nothing in an inspector whose workspace was left, and opens on the next press once it is back", async () => {
    const controller = newController();
    const stage = document.createElement("div");
    document.body.append(stage);
    const panel = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller, stage);
    controller.select("answer");
    const root = panel.shadowRoot!;
    press(root, "[data-options-edit]");
    stage.style.display = "none";
    await landed();
    expect(dialogs(root)).toEqual([]);

    stage.style.display = "";
    press(root, "[data-options-edit]");
    expect(dialogs(root)).toHaveLength(1);
  });
});
