// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { dialogs, landed, newController, panelIn, press, settle } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * The unsaved-changes prompt came up while the dialog loaded: the dialog does not open over it,
 * and the prompt keeps the focus. The chunk is held back until the test lets it in.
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
    await land();
    expect(dialogs(root)).toEqual([]);
    // Only the question is up.
    expect(root.querySelectorAll("dialog[open]")).toHaveLength(1);
  });
});
