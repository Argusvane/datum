// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderWords } from "../../form-engine/builder/logic/builder-texts.js";
import { newGeneratedPdfLayout } from "../../form-engine/builder/pdf-designer/layout-catalog.js";
import { createPdfDesigner } from "../../form-engine/builder/pdf-designer/pdf-designer.js";
import { areaWords } from "../../form-engine/builder/pdf-designer/pdf-texts-en.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { PDF_DOCUMENT_COMPONENT_TYPE } from "../../form-engine/core/schema/pdf-layout.js";
import { pdfComponentDefinitions, type PdfComponentText } from "../../form-engine/render/pdf/pdf-components.js";

/** A generated PDF layout's document settings, as the inspector draws them on the layout's root. */

const form: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "a", type: "text", configuration: { label: "A" } }] }
};

async function rootModel() {
  const designer = await createPdfDesigner({
    formRoot: form,
    layout: newGeneratedPdfLayout({ id: "copy", formRoot: form, from: "form" })
  });
  const controller = new BuilderController(designer.builderOptions);
  return controller.inspectorModel("document")!;
}

/** Every setting the root offers, in the order the inspector has always drawn them. */
const EVERY_SETTING = [
  "name",
  "page.size",
  "page.orientation",
  "page.margins.top",
  "page.margins.right",
  "page.margins.bottom",
  "page.margins.left",
  "page.header.height",
  "page.footer.height",
  "accessibility.tagged",
  "accessibility.displayDocTitle",
  "accessibility.lang",
  "accessibility.title",
  "conformance.pdfa",
  "conformance.outputIntent.profile",
  "conformance.outputIntent.identifier",
  "conformance.outputIntent.info",
  "conformance.outputIntent.registry",
  "conformance.attachData",
  "conformance.attachment.name",
  "conformance.attachment.description",
  "attachments.budgetMb",
  "attachments.onExceeded",
  "signature.required",
  "signature.field",
  "signature.certify",
  "signature.reason",
  "signature.commitment.type",
  "signature.commitment.statement",
  "signature.location",
  "signature.name",
  "signature.subFilter",
  "signature.timestamp",
  "theme",
  "renditionDefaults.*"
];

describe("a generated PDF layout's root in the inspector", () => {
  it("draws every one of its settings, once each, in the order it always has", async () => {
    const model = await rootModel();
    const drawn = model.sections.flatMap((section) => section.fields.map((field) => field.propertyPath));
    expect(drawn).toEqual(EVERY_SETTING);
    // The declaration lists them in that order too: no setting is declared and left out of every section.
    const declared = pdfComponentDefinitions().find((d) => d.type === PDF_DOCUMENT_COMPONENT_TYPE)!.propertyEditor!;
    expect((declared.fields ?? []).map((field) => field.propertyPath)).toEqual(EVERY_SETTING);
  });

  it("groups them into six sections: Page, Accessibility, Archival (PDF/A), Attachments, Signature and Appearance", async () => {
    const model = await rootModel();
    expect(model.sections.map((section) => [section.title, section.fields.length])).toEqual([
      ["Page", 9],
      ["Accessibility", 4],
      ["Archival (PDF/A)", 8],
      ["Attachments", 2],
      ["Signature", 10],
      ["Appearance", 2]
    ]);
    expect(model.sections.map((section) => section.fields.map((field) => field.propertyPath)[0])).toEqual([
      "name",
      "accessibility.tagged",
      "conformance.pdfa",
      "attachments.budgetMb",
      "signature.required",
      "theme"
    ]);
    // Every section starts open: none is folded by default.
    expect(model.sections.every((section) => section.folded !== true)).toBe(true);
  });

  it("gives its sections ids no other inspector section uses, so folding one folds nothing elsewhere", async () => {
    const model = await rootModel();
    const ids = model.sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(6);
    // The natural sections, the Style tab's, the Form panel's own and the PDF template root's.
    const taken = [
      "content",
      "data",
      "settings",
      "rows",
      "validation",
      "behavior",
      "presentation",
      "chrome",
      "print",
      "pdf",
      "identity",
      "formulas",
      "assistants",
      "template",
      "fill",
      "archival",
      "signature",
      "page"
    ];
    for (const id of ids) {
      expect(taken, id).not.toContain(id);
    }
  });

  it("words the section headings through the builder's catalog, English where it says nothing", () => {
    const words = new BuilderWords();
    words.locale = "fr";
    words.catalog = { fr: { "pdfComponent.doc.section.page": "Page et marges" } };
    const spoken = areaWords(words);
    const texts: PdfComponentText = (key, params) => spoken.text(key, params);
    const sections = pdfComponentDefinitions({ texts }).find((d) => d.type === PDF_DOCUMENT_COMPONENT_TYPE)!
      .propertyEditor!.sections!;
    expect(sections.map((section) => section.title)).toEqual([
      "Page et marges",
      "Accessibility",
      "Archival (PDF/A)",
      "Attachments",
      "Signature",
      "Appearance"
    ]);
  });
});
