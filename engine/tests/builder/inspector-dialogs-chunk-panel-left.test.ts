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
 * The inspector's dialogs load as a chunk of their own on the first press that opens one. A press
 * made while it loads opens nothing, and reports nothing, if its panel has left the page by the
 * time the chunk arrives: put back, the panel shows no dialog. The chunk is held back here until
 * the test lets it in.
 */

const chunk = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release(), landed: false };
});

vi.mock("../../form-engine/builder/web-component/panels/inspector-dialogs.js", async (importOriginal) => {
  await chunk.arrived;
  const module = await importOriginal();
  chunk.landed = true;
  return module;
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
/** Lets every promise and timer queued so far settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function inspector(controller: BuilderController): DatumBuilderPropertiesElement {
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  document.body.append(panel);
  controller.select("answer");
  return panel;
}

const newController = (): BuilderController =>
  new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

describe("the inspector's dialogs while their chunk loads, when the panel leaves the page", () => {
  it("drops the press: no dialog when the panel is back, and no error", async () => {
    const errors: unknown[] = [];
    document.body.addEventListener("datum-error", (event) => errors.push((event as CustomEvent).detail));
    const panel = inspector(newController());
    const root = panel.shadowRoot!;
    root.querySelector<HTMLElement>("[data-options-edit]")!.click();
    await settle();
    panel.remove();
    chunk.release();
    await vi.waitFor(() => expect(chunk.landed).toBe(true), { timeout: 5000 });
    await settle();
    document.body.append(panel);
    await settle();
    expect(dialogs(root)).toEqual([]);
    expect(errors).toEqual([]);

    // Back on the page, a press opens at once.
    root.querySelector<HTMLElement>("[data-options-edit]")!.click();
    expect(dialogs(root)).toHaveLength(1);
  });
});
