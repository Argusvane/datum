// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { newGeneratedPdfLayout } from "../../form-engine/builder/pdf-designer/layout-catalog.js";
import { createPdfDesigner } from "../../form-engine/builder/pdf-designer/pdf-designer.js";
import type { PdfGeneratedLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { FormState } from "../../form-engine/core/state/form-state.js";
import type { DataSourceResolver } from "../../form-engine/render/core/component-options.js";
import { deriveDefaultPdfLayout } from "../../form-engine/render/pdf/default-layout.js";
import { buildPdfRenderModel } from "../../form-engine/render/pdf/pdf-render-model.js";

function state(values: Record<string, unknown>): FormState {
  return {
    values,
    touched: new Set(),
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale: "en"
  };
}

const resolver: DataSourceResolver = { resolveDataSource: async () => undefined };

const form: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "a", type: "text", configuration: { label: "A" } }] }
};

describe("a layout's document settings in the designer", () => {
  it("prints the page the inspector set on a layout started from the form", async () => {
    const designer = await createPdfDesigner({
      formRoot: form,
      layout: newGeneratedPdfLayout({ id: "copy", formRoot: form, from: "form" })
    });
    const controller = new BuilderController(designer.builderOptions);
    controller.setProperty("document", "page.size", "A4");
    controller.setProperty("document", "page.orientation", "landscape");
    const saved = designer.layoutFrom(controller.snapshot());
    const model = await buildPdfRenderModel(form, state({ a: "x" }), resolver, {}, { layout: saved });
    expect(model.document!.page.size).toBe("A4");
    expect(model.document!.page.orientation).toBe("landscape");
    // The derived footer band is still there: the setting moved, it was not lost.
    expect(model.document!.page.footer).toEqual({ height: 24 });
  });

  it("derives a layout whose page setup is on its root, where the designer edits it", () => {
    const layout = deriveDefaultPdfLayout(form);
    expect(layout.page).toBeUndefined();
    expect(layout.root.configuration).toEqual({ page: { footer: { height: 24 } } });
  });

  it("moves a layout's own document settings onto the root it edits, and prints what it shows", async () => {
    const given: PdfGeneratedLayout = {
      id: "hand",
      kind: "generated",
      page: { size: "Legal", footer: { height: 30 } },
      accessibility: { tagged: false },
      theme: "plain",
      renditionDefaults: { "*": "field" },
      root: {
        id: "document",
        type: "pdf-document",
        configuration: { page: { size: "A4" } },
        children: { body: [], header: [], footer: [] }
      }
    };
    const designer = await createPdfDesigner({ formRoot: form, layout: given });
    const configuration = designer.builderOptions.initialRoot!.configuration as Record<string, unknown>;
    // The layout's own setting wins, as it does when the layout prints.
    expect(configuration.page).toEqual({ size: "Legal", footer: { height: 30 } });
    expect(configuration.accessibility).toEqual({ tagged: false });
    expect(configuration.theme).toBe("plain");
    expect(configuration.renditionDefaults).toEqual({ "*": "field" });

    const controller = new BuilderController(designer.builderOptions);
    controller.setProperty("document", "page.orientation", "landscape");
    const saved = designer.layoutFrom(controller.snapshot());
    expect(saved.page).toBeUndefined();
    expect(saved.accessibility).toBeUndefined();
    expect(saved.theme).toBeUndefined();
    expect(saved.renditionDefaults).toBeUndefined();
    expect((saved.root.configuration as Record<string, unknown>).page).toEqual({
      size: "Legal",
      footer: { height: 30 },
      orientation: "landscape"
    });
  });
});
