// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { dialogs, landed, newController, panelIn, press } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * The inspector's workspace was left while its dialog loaded: nothing opens in it, and the next
 * press opens once the workspace is back. A dialog opened in a panel that is not drawn is modal
 * with no box, and the page goes inert with nothing to answer. The chunk is held back until the
 * test lets it in.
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
    await land();
    expect(dialogs(root)).toEqual([]);

    stage.style.display = "";
    press(root, "[data-options-edit]");
    expect(dialogs(root)).toHaveLength(1);
  });
});
