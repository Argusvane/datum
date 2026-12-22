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
 * The unsaved-changes prompt came up while the dialog loaded: the dialog does not open over it.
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

describe("the inspector's dialogs when the chunk lands: prompt up", () => {
  it("opens no dialog over the unsaved-changes prompt that came up while it loaded", async () => {
    const controller = newController();
    const panel = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller);
    controller.select("answer");
    const root = panel.shadowRoot!;
    const label = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
    label.value = "Réponse";
    label.dispatchEvent(new Event("input", { bubbles: true }));
    press(root, "[data-options-edit]");
    expect(controller.requestSelect("other")).toBe(false);
    await settle();
    expect(root.querySelector("dialog[open]")).not.toBeNull();
    await landed();
    expect(dialogs(root)).toEqual([]);
    // Only the question is up.
    expect(root.querySelectorAll("dialog[open]")).toHaveLength(1);
  });
});
