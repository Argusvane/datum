// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { showBuilderModal } from "../../form-engine/builder/web-component/shared/modal-place.js";
import { dialogs, landed, newController, panelIn, press } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * Another builder modal came up while the dialog loaded (the canvas's Delete question, the
 * command palette): the dialog does not open over it. The chunk is held back until the test lets
 * it in.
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

const land = (): Promise<void> => landed(chunk.release);

describe("the inspector's dialogs when the chunk lands: another modal up", () => {
  it("opens nothing over a builder modal in another element, and opens once it is closed", async () => {
    const controller = newController();
    const panel = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller);
    controller.select("answer");
    const root = panel.shadowRoot!;
    press(root, "[data-options-edit]");
    const question = document.body.appendChild(document.createElement("dialog"));
    showBuilderModal(question);
    await land();
    expect(dialogs(root)).toEqual([]);

    question.removeAttribute("open");
    press(root, "[data-options-edit]");
    expect(dialogs(root)).toHaveLength(1);
  });
});
