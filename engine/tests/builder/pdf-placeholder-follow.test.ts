import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { dependentsOf, withoutDependents } from "../../form-engine/builder/controller/dependents.js";
import { missingLayoutBindings } from "../../form-engine/builder/pdf-designer/layout-bindings.js";
import {
  followRenameInLayoutTree,
  renamePdfLayoutConditions
} from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import {
  createPdfTemplateDesigner,
  followRenameInTemplateTree
} from "../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import {
  PDF_DOCUMENT_COMPONENT_TYPE,
  PDF_REPEAT_COMPONENT_TYPE,
  type PdfConfiguration,
  type PdfGeneratedLayout,
  type PdfTemplateLayout
} from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";

/**
 * A form field renamed or removed, followed into the `{{path}}` placeholders of a PDF layout's
 * text: a generated layout's text block and signature caption, a template layout's `template`
 * fill. Without it the placeholders keep the old name and print blank, and nothing says so.
 */

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "firstName", type: "text", configuration: { label: "First name" } },
      { id: "lastName", type: "text", configuration: { label: "Last name" } },
      {
        id: "applicant",
        type: "container",
        configuration: { label: "Applicant" },
        children: { content: [{ id: "email", type: "text", configuration: {} }] }
      },
      {
        id: "items",
        type: "repeating-section",
        configuration: {},
        collection: { collectionPath: "items" },
        children: { content: [{ id: "sku", type: "text", configuration: {} }] }
      }
    ]
  }
};

const generated = (): PdfGeneratedLayout => ({
  id: "letter",
  kind: "generated",
  name: "Letter",
  root: {
    id: "document",
    type: PDF_DOCUMENT_COMPONENT_TYPE,
    configuration: {},
    children: {
      body: [
        {
          id: "hello",
          type: "pdf-text",
          configuration: { text: "Dear {{ firstName }}, {{lastName}} (page {{$page}})" }
        },
        { id: "sig", type: "pdf-signature", configuration: { label: "Signed by {{firstName}}" } },
        {
          id: "rep",
          type: PDF_REPEAT_COMPONENT_TYPE,
          configuration: { collectionPath: "items" },
          children: {
            body: [{ id: "row", type: "pdf-text", configuration: { text: "{{$row.firstName}} #{{$rowNumber}}" } }]
          }
        }
      ],
      header: [],
      footer: []
    }
  }
});

const template = (): PdfTemplateLayout =>
  ({
    id: "paper",
    kind: "template",
    name: "Paper",
    template: { storage: "url", name: "p.pdf", type: "application/pdf", size: 1, ref: "/p.pdf" },
    fields: [
      { pdfField: "Greeting", source: { kind: "template", text: "Hello {{firstName}} {{lastName}}" } },
      { pdfField: "Last", source: { kind: "component", componentId: "lastName" } }
    ],
    areas: [
      {
        id: "a1",
        label: "Stamp",
        page: 1,
        rect: { x: 0, y: 0, width: 10, height: 10 },
        source: { kind: "template", text: "{{firstName}}" }
      }
    ]
  }) as unknown as PdfTemplateLayout;

const configuration = (): PdfConfiguration => ({ layouts: [generated(), template()] });

const textOf = (layout: PdfGeneratedLayout, id: string): unknown => {
  const find = (node: ComponentNode): ComponentNode | undefined =>
    node.id === id
      ? node
      : Object.values(node.children ?? {})
          .flat()
          .map(find)
          .find((found) => found !== undefined);
  const node = find(layout.root)!;
  const config = node.configuration as Record<string, unknown>;
  return node.type === "pdf-signature" ? config.label : config.text;
};

describe("a rename follows into PDF placeholders", () => {
  it("rewrites a saved generated layout's text and caption, and a template layout's fills", () => {
    const followed = renamePdfLayoutConditions(configuration(), "firstName", "givenName");
    expect(followed.renamed).toEqual(["letter", "paper"]);
    const [letter, paper] = followed.configuration.layouts! as [PdfGeneratedLayout, PdfTemplateLayout];
    // The spacing inside the braces stays, the page token and the other field stay.
    expect(textOf(letter, "hello")).toBe("Dear {{ givenName }}, {{lastName}} (page {{$page}})");
    expect(textOf(letter, "sig")).toBe("Signed by {{givenName}}");
    // `{{$row.firstName}}` reads the repeat's entry by its own key, not the form's field.
    expect(textOf(letter, "row")).toBe("{{$row.firstName}} #{{$rowNumber}}");
    expect(paper.fields[0]!.source).toEqual({ kind: "template", text: "Hello {{givenName}} {{lastName}}" });
    expect(paper.fields[1]!.source).toEqual({ kind: "component", componentId: "lastName" });
    expect(paper.areas![0]!.source).toEqual({ kind: "template", text: "{{givenName}}" });
    // Nothing named: the configuration itself.
    const before = configuration();
    expect(renamePdfLayoutConditions(before, "nobody", "somebody").configuration).toBe(before);
  });

  it("follows the move of the data for a placeholder that reads by value path", () => {
    const layout = generated();
    (layout.root.children!.body![0]!.configuration as Record<string, unknown>).text = "Mail {{applicant.email}}";
    const followed = renamePdfLayoutConditions({ layouts: [layout] }, "email", "mail", {
      from: "applicant.email",
      to: "applicant.mail"
    });
    expect(textOf(followed.configuration.layouts![0] as PdfGeneratedLayout, "hello")).toBe("Mail {{applicant.mail}}");
  });

  it("rewrites an open generated layout's text in one undo step, and an unsaved draft of it too", () => {
    const controller = new BuilderController({ initialRoot: generated().root });
    controller.setDraftProperty("sig", "label", "Draft {{firstName}}");
    expect(followRenameInLayoutTree(controller, "firstName", "givenName")).toBe(true);
    expect(controller.getProperty("hello", "text")).toBe("Dear {{ givenName }}, {{lastName}} (page {{$page}})");
    expect(controller.getProperty("sig", "label")).toBe("Signed by {{givenName}}");
    expect(controller.draftProperty("sig", "label")).toBe("Draft {{givenName}}");
    controller.undo();
    expect(controller.getProperty("hello", "text")).toBe("Dear {{ firstName }}, {{lastName}} (page {{$page}})");
    expect(followRenameInLayoutTree(controller, "nobody", "somebody")).toBe(false);
  });

  it("rewrites an open template designer's template fills", () => {
    const inspection: PdfTemplateInfo = {
      pageCount: 1,
      pages: [{ index: 1, width: 612, height: 792 }],
      fields: [
        {
          name: "Greeting",
          kind: "text",
          page: 1,
          rect: { x: 1, y: 1, width: 100, height: 20 },
          readOnly: false,
          required: false
        },
        {
          name: "Last",
          kind: "text",
          page: 1,
          rect: { x: 1, y: 30, width: 100, height: 20 },
          readOnly: false,
          required: false
        }
      ],
      hasXfa: false,
      encrypted: false
    };
    const designer = createPdfTemplateDesigner({ layout: template(), inspection, formRoot: FORM });
    const controller = new BuilderController();
    controller.setOptions(designer.builderOptions);
    expect(followRenameInTemplateTree(controller, "firstName", "givenName").changed).toBe(true);
    const folded = designer.layoutFrom(controller.snapshot());
    expect(folded.fields.map((mapping) => mapping.source)).toEqual([
      { kind: "template", text: "Hello {{givenName}} {{lastName}}" },
      { kind: "component", componentId: "lastName" }
    ]);
    expect(folded.areas?.[0]?.source).toEqual({ kind: "template", text: "{{givenName}}" });
    expect(followRenameInTemplateTree(controller, "firstName", "givenName").changed).toBe(false);
  });
});

describe("a placeholder naming no field is a missing binding", () => {
  it("lists the names a text, caption or template fill reads that the form lacks, and nothing for the PDF's own names", () => {
    expect(missingLayoutBindings(FORM, configuration())).toEqual([]);
    const without: ComponentNode = {
      ...FORM,
      children: { content: FORM.children!.content!.filter((node) => node.id !== "firstName") }
    };
    expect(missingLayoutBindings(without, configuration())).toEqual([
      { layoutId: "letter", name: "firstName" },
      { layoutId: "paper", name: "firstName" }
    ]);
    const layout = generated();
    (layout.root.children!.body![0]!.configuration as Record<string, unknown>).text =
      "{{applicant.email}} {{nobody.x}} {{$host.role}} {{$pages}}";
    expect(missingLayoutBindings(FORM, { layouts: [layout] })).toEqual([{ layoutId: "letter", name: "nobody" }]);
  });
});

describe("removing a field read by a placeholder", () => {
  it("lists a template fill that reads it as a use", () => {
    const pdf: PdfConfiguration = { layouts: [template()] };
    const found = dependentsOf({ root: FORM, pdf }, "firstName").map(
      (entry) => entry.kind === "pdf" && `${entry.where}:${entry.detail ?? ""}`
    );
    expect(found).toEqual(["field:Greeting", "area:Stamp"]);
    expect(dependentsOf({ root: FORM, pdf }, "applicant")).toEqual([]);
  });

  it('takes the placeholder out of the text with "Also remove references", keeping the rest of the words', () => {
    const cleared = withoutDependents({ root: FORM, pdf: configuration() }, "firstName");
    const [letter, paper] = cleared.pdf!.layouts! as [PdfGeneratedLayout, PdfTemplateLayout];
    expect(textOf(letter, "hello")).toBe("Dear , {{lastName}} (page {{$page}})");
    expect(textOf(letter, "sig")).toBe("Signed by ");
    expect(textOf(letter, "row")).toBe("{{$row.firstName}} #{{$rowNumber}}");
    expect(paper.fields.map((mapping) => mapping.source)).toEqual([
      { kind: "template", text: "Hello  {{lastName}}" },
      { kind: "component", componentId: "lastName" }
    ]);
    // A fill with nothing left but the placeholder fills nothing: it goes, as an area drawn from the field would.
    expect(paper.areas).toEqual([]);
    // A field no placeholder reads leaves the layouts as they were.
    expect(withoutDependents({ root: FORM, pdf: configuration() }, "applicant").pdf).toBeUndefined();
  });
});
