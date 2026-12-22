// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATUM_BUILDER_FORM_PANEL_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels
} from "../../form-engine/builder/web-component/builder-panels.js";
import { dialogs, landed, newController, panelIn, press, settle } from "../fixtures/inspector-dialogs-chunk.js";

/**
 * The inspector was folded to its stub while its dialog loaded: it draws no dialog, so none opens
 * and none is left to come back when it is unfolded, and the Form panel's own Edit messages…
 * still opens. A dialog counted for a panel that shows nothing would block every other one. The
 * chunk is held back until the test lets it in.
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

describe("the inspector's dialogs when the chunk lands: inspector folded", () => {
  it("opens nothing in a folded inspector, leaves no state, and lets the Form panel open its dialog", async () => {
    const controller = newController();
    const inspector = panelIn(DATUM_BUILDER_PROPERTIES_TAG, controller);
    const formPanel = panelIn(DATUM_BUILDER_FORM_PANEL_TAG, controller);
    controller.select("answer");
    const asked = inspector.editOptions("answer");
    inspector.collapsed = true;
    await land();
    await expect(asked).resolves.toBe(false);

    press(formPanel.shadowRoot!, "[data-messages-edit]");
    expect(formPanel.shadowRoot!.querySelectorAll("dialog[open]")).toHaveLength(1);
    formPanel.shadowRoot!.querySelector("dialog[open]")!.removeAttribute("open");

    // Unfolded, the inspector shows no stale options dialog.
    inspector.collapsed = false;
    await settle();
    expect(dialogs(inspector.shadowRoot!)).toEqual([]);
  });
});
