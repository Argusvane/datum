// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The inspector's dialogs (the options and messages editor, the larger text editor) load as a chunk
 * of their own on the first press that opens one. Presses made while it loads are not lost and do
 * not stack: the latest one opens, once, with focus where an open puts it; a press on a component
 * the author has since left opens nothing. The chunk is held back here until the test lets it in.
 */

const chunk = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release(), asked: 0 };
});

vi.mock("../../form-engine/builder/web-component/panels/inspector-dialogs.js", async (importOriginal) => {
  chunk.asked += 1;
  await chunk.arrived;
  return importOriginal();
});

defineBuilderPanels();

afterEach(() => {
  document.body.innerHTML = "";
});

const LONG = "Pick the answer that fits best, and say why in the box that follows it. ".repeat(4).trim();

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
            description: LONG,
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

function inspector(): { controller: BuilderController; panel: DatumBuilderPropertiesElement; root: ShadowRoot } {
  const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  document.body.append(panel);
  controller.select("answer");
  return { controller, panel, root: panel.shadowRoot! };
}

const dialogs = (root: ShadowRoot): HTMLDialogElement[] => [
  ...root.querySelectorAll<HTMLDialogElement>("dialog[data-options-dialog]")
];
const press = (root: ShadowRoot, selector: string): void => root.querySelector<HTMLElement>(selector)!.click();
/** Lets every promise and timer queued so far settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("the inspector's dialogs while their chunk loads", () => {
  it("opens the latest press once the chunk is in, once, with focus in its first box", async () => {
    const { panel, root } = inspector();
    press(root, "[data-options-edit]");
    press(root, "[data-open-larger]");
    // The canvas's "No options yet" asks too, and hears whether it opened once it has.
    const fromCanvas = panel.editOptions("answer");
    press(root, "[data-messages-edit]");
    press(root, "[data-messages-edit]");
    await settle();
    // Nothing is up while it loads, and the panel stays as it was.
    expect(dialogs(root)).toEqual([]);
    expect(root.querySelector("[data-options-edit]")).not.toBeNull();
    expect(chunk.asked).toBe(1);
    chunk.release();
    await vi.waitFor(() => expect(dialogs(root)).toHaveLength(1), { timeout: 5000 });
    // The canvas's ask was not the latest: it opened nothing.
    await expect(fromCanvas).resolves.toBe(false);
    await settle();
    expect(dialogs(root)).toHaveLength(1);
    const [up] = dialogs(root);
    expect(up!.dataset.optionsKind).toBe("messages");
    expect(up!.open).toBe(true);
    expect(root.activeElement).toBe(root.querySelector('[data-options-new="value"]'));
    // Once the chunk is in, a press opens at once, as before.
    press(root, "[data-options-cancel]");
    expect(dialogs(root)).toEqual([]);
    press(root, "[data-open-larger]");
    expect(root.querySelector("dialog[data-text-editor]")).not.toBeNull();
    expect(root.activeElement).toBe(root.querySelector("[data-text-editor-box]"));
    press(root, "[data-options-cancel]");
    await expect(panel.editOptions("answer")).resolves.toBe(true);
    expect(dialogs(root)[0]!.dataset.optionsKind).toBe("options");
    expect(chunk.asked).toBe(1);
  });
});
