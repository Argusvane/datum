// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { missingLayoutBindings } from "../../form-engine/builder/pdf-designer/layout-bindings.js";
import {
  followRenameInLayoutTree,
  renamePdfLayoutConditions
} from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import { createPdfDesigner } from "../../form-engine/builder/pdf-designer/pdf-designer.js";
import type { PdfConfiguration, PdfGeneratedLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/** A text block's `expression` (the tree the inspector writes) reads the form as its placeholders do. */

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "qty", type: "number", configuration: { label: "Quantity" } },
      { id: "price", type: "number", configuration: { label: "Price" } }
    ]
  }
};

const TOTAL = {
  kind: "arithmetic",
  operator: "multiply",
  left: { kind: "path", path: "qty" },
  right: { kind: "path", path: "price" }
};

function layout(): PdfGeneratedLayout {
  return {
    id: "record",
    kind: "generated",
    root: {
      id: "document",
      type: "pdf-document",
      configuration: {},
      children: {
        body: [{ id: "total", type: "pdf-text", configuration: { text: "Total", expression: TOTAL } }],
        header: [],
        footer: []
      }
    }
  };
}

const expressionOf = (root: ComponentNode): unknown =>
  (root.children!.body![0]!.configuration as { expression: unknown }).expression;

describe("a pdf-text expression", () => {
  it("follows a rename in the catalog", () => {
    const configuration: PdfConfiguration = { layouts: [layout()] };
    const result = renamePdfLayoutConditions(configuration, "qty", "quantity");
    expect(result.renamed).toEqual(["record"]);
    expect(expressionOf((result.configuration.layouts![0] as PdfGeneratedLayout).root)).toEqual({
      ...TOTAL,
      left: { kind: "path", path: "quantity" }
    });
    // One that names no such field is the same object.
    expect(renamePdfLayoutConditions(configuration, "other", "else").configuration).toBe(configuration);
  });

  it("follows a rename in an open designer's tree, its unsaved draft too", async () => {
    const designer = await createPdfDesigner({ formRoot: FORM, layout: layout() });
    const controller = new BuilderController(designer.builderOptions);
    expect(followRenameInLayoutTree(controller, "price", "unitPrice")).toBe(true);
    expect(expressionOf(controller.snapshot())).toEqual({ ...TOTAL, right: { kind: "path", path: "unitPrice" } });

    const drafted = { kind: "path", path: "qty" };
    controller.setDraftProperty("total", "expression", drafted);
    followRenameInLayoutTree(controller, "qty", "count");
    expect(expressionOf(controller.snapshot())).toEqual({
      ...TOTAL,
      left: { kind: "path", path: "count" },
      right: { kind: "path", path: "unitPrice" }
    });
    expect(controller.draftProperty("total", "expression")).toEqual({ kind: "path", path: "count" });
  });

  it("is reported when it reads a field the form no longer has", () => {
    const configuration: PdfConfiguration = { layouts: [layout()] };
    const without: ComponentNode = { ...FORM, children: { content: [FORM.children!.content![0]!] } };
    expect(missingLayoutBindings(without, configuration)).toEqual([{ layoutId: "record", name: "price" }]);
    expect(missingLayoutBindings(FORM, configuration)).toEqual([]);
  });
});
