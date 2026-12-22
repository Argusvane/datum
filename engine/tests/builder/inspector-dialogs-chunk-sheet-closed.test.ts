// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { dialogs, landed, newController, panelIn } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * The phone's settings sheet was closed while the dialog loaded: the inspector in it is left with
 * no dialog state behind. A dialog opened in a panel that is not drawn is modal with no box, and
 * the page goes inert with nothing to answer. The chunk is held back until the test lets it in.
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

describe("the inspector's dialogs when the chunk lands: sheet closed", () => {
  it("opens nothing in a phone sheet closed while the dialog loaded", async () => {
    const controller = newController();
    const sheet = document.createElement("div");
    document.body.append(sheet);
    const panel = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller, sheet);
    controller.select("answer");
    const asked = panel.editOptions("answer");
    sheet.hidden = true;
    await land();
    await expect(asked).resolves.toBe(false);
    expect(dialogs(panel.shadowRoot!)).toEqual([]);
  });
});
