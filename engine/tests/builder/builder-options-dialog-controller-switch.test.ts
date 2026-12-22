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

/*
 * The Options dialog belongs to the document it was opened on. When the panel is handed another
 * controller (a mode or document switch) while the dialog is up, the dialog goes with the old
 * document: its Apply, even pressed on markup still on the page, never writes into the new one.
 */

defineBuilderPanels();

afterEach(() => {
  document.body.innerHTML = "";
});

const OPTIONS = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" }
];

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [{ id: "answer", type: "radio", configuration: { label: "Answer", options: structuredClone(OPTIONS) } }]
    }
  }) as ComponentNode;

const controllerOf = (): BuilderController =>
  new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

async function openOptions(): Promise<{
  a: BuilderController;
  panel: DatumBuilderPropertiesElement;
  root: ShadowRoot;
}> {
  const a = controllerOf();
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = a;
  document.body.append(panel);
  a.select("answer");
  const root = panel.shadowRoot!;
  root.querySelector<HTMLElement>("[data-options-edit]")!.click();
  // The dialogs are a lazy chunk: the first open waits for it.
  await vi.waitFor(() => expect(root.querySelector("dialog[data-options-dialog]")).not.toBeNull(), { timeout: 5000 });
  const label = root.querySelector<HTMLInputElement>('[data-option-row="0"][data-option-part="label"]')!;
  label.value = "YES EDITED";
  label.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  return { a, panel, root };
}

describe("the Options dialog across a controller switch", () => {
  it("closes when the panel is handed another controller, and writes into neither document", async () => {
    const { a, panel, root } = await openOptions();
    const apply = root.querySelector<HTMLElement>("[data-options-apply]")!;
    const b = controllerOf();
    b.select("answer");
    panel.controller = b;
    expect(root.querySelector("[data-options-apply]")).toBeNull();
    apply.click();
    expect(b.getProperty("answer", "options")).toEqual(OPTIONS);
    expect(a.getProperty("answer", "options")).toEqual(OPTIONS);
  });

  it("drops the dialog even when the switch comes while the panel cannot paint", async () => {
    const { a, panel, root } = await openOptions();
    const apply = root.querySelector<HTMLElement>("[data-options-apply]")!;
    const b = controllerOf();
    b.select("answer");
    // A shell setting several properties in a row holds the panel's paints meanwhile.
    panel.suspendPaints();
    panel.controller = b;
    apply.click();
    panel.resumePaints();
    expect(b.getProperty("answer", "options")).toEqual(OPTIONS);
    expect(a.getProperty("answer", "options")).toEqual(OPTIONS);
    expect(root.querySelector("[data-options-apply]")).toBeNull();
  });
});
