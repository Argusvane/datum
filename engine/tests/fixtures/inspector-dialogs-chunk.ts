import { expect, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { DatumBuilderPropertiesElement } from "../../form-engine/builder/web-component/builder-panels.js";
import { loadedDialogs } from "../../form-engine/builder/web-component/panels/inspector-dialogs-loader.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "./agent-builder-definitions.js";

/*
 * What the tests of the inspector's lazy dialogs share. The `vi.mock` that holds the chunk back has
 * to sit in each test file, and so does one file per scenario: once the chunk has landed, later
 * presses in the same file take the synchronous path.
 */

/** A radio with options and a text component, to open the options editor on and to select away to. */
export const form = (): ComponentNode =>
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

export const newController = (): BuilderController =>
  new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

export function panelIn(
  tag: string,
  controller: BuilderController,
  parent: HTMLElement = document.body
): DatumBuilderPropertiesElement {
  const panel = document.createElement(tag) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  parent.append(panel);
  return panel;
}

export const dialogs = (root: ShadowRoot): HTMLDialogElement[] => [
  ...root.querySelectorAll<HTMLDialogElement>("dialog[data-options-dialog]")
];

export const press = (root: ShadowRoot, selector: string): void => root.querySelector<HTMLElement>(selector)!.click();

/** Lets every promise and timer queued so far settle. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Lets the held chunk in, and waits until it has landed and what it opened has settled. */
export async function landed(release: () => void): Promise<void> {
  release();
  await vi.waitFor(() => expect(loadedDialogs()).toBeDefined(), { timeout: 5000 });
  await settle();
}
