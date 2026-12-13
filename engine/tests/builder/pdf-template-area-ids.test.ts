import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { createPdfTemplateDesigner } from "../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import { PDF_TEMPLATE_AREAS_SLOT } from "../../form-engine/render/pdf/pdf-template-components.js";
import type { PdfTemplateArea, PdfTemplateLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";

/** An area's id is the layout's; the designer's root is its own, and never takes an area's id. */

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
};
const INSPECTION: PdfTemplateInfo = {
  pageCount: 1,
  pages: [{ index: 1, width: 612, height: 792 }],
  fields: [],
  hasXfa: false,
  encrypted: false
};
const TEMPLATE = { storage: "url", name: "paper.pdf", type: "application/pdf", size: 3072, ref: "/paper.pdf" } as const;

function area(id: string): PdfTemplateArea {
  return {
    id,
    page: 1,
    rect: { x: 10, y: 10, width: 100, height: 20 },
    source: { kind: "component", componentId: "name" }
  };
}

describe("a template area whose id is the designer root's", () => {
  it("keeps the area its own node, edited and saved under its id", () => {
    const layout: PdfTemplateLayout = {
      id: "paper",
      kind: "template",
      template: TEMPLATE as never,
      fields: [],
      areas: [area("template"), area("template-root")],
      options: { flatten: true }
    };
    const designer = createPdfTemplateDesigner({ layout, inspection: INSPECTION, formRoot: FORM });
    const controller = new BuilderController(designer.builderOptions);
    const root = controller.snapshot();
    expect(root.id).not.toBe("template");
    expect(root.id).not.toBe("template-root");
    expect(root.children![PDF_TEMPLATE_AREAS_SLOT]!.map((node) => node.id)).toEqual(["template", "template-root"]);

    controller.setProperty("template", "label", "Applicant");
    controller.setProperty(root.id, "options.flatten", false);
    const saved = designer.layoutFrom(controller.snapshot());
    expect(saved.areas!.map((entry) => [entry.id, entry.label])).toEqual([
      ["template", "Applicant"],
      ["template-root", undefined]
    ]);
    expect(saved.options).toBeUndefined();
  });
});
