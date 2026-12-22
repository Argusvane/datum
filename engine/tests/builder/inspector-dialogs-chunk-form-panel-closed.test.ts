// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_FORM_PANEL_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { dialogs, landed, newController, panelIn, press, settle } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * The Form panel was closed while its dialog loaded: it does not count as having a dialog up, so
 * Edit options on a component opens, and the stale dialog does not come back with the panel. A
 * dialog opened in a panel that is not drawn is modal with no box, and the page goes inert with
 * nothing to answer. The chunk is held back until the test lets it in.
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

describe("the inspector's dialogs when the chunk lands: form panel closed", () => {
  it("does not count a Form panel closed while its dialog loaded: Edit options on a component opens", async () => {
    const controller = newController();
    const inspector = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller);
    const formPanel = panelIn(DATUM_BUILDER_FORM_PANEL_TAG, controller);
    controller.select("answer");
    press(formPanel.shadowRoot!, "[data-messages-edit]");
    formPanel.hidden = true;
    await land();
    expect(dialogs(formPanel.shadowRoot!)).toEqual([]);

    press(inspector.shadowRoot!, "[data-options-edit]");
    expect(dialogs(inspector.shadowRoot!)).toHaveLength(1);
    // Shown again, the Form panel does not bring the stale dialog back.
    formPanel.hidden = false;
    await settle();
    expect(dialogs(formPanel.shadowRoot!)).toEqual([]);
  });
});
