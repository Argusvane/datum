import { describe, expect, it } from "vitest";

import { renamePlaceholderPaths } from "../../form-engine/builder/formula/rename.js";
import { missingLayoutBindings } from "../../form-engine/builder/pdf-designer/layout-bindings.js";
import { renamePdfLayoutConditions } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import { createPdfTemplateDesigner } from "../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import { missingPrintSlotBindings } from "../../form-engine/builder/print/print-slot-bindings.js";
import { sourceHash } from "../../form-engine/core/localization/translations.js";
import type {
  PdfConfiguration,
  PdfGeneratedLayout,
  PdfTemplateLayout
} from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { isRendererPlaceholder, rendererSpellingOf } from "../../form-engine/core/text/placeholders.js";
import type { PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";
import { renderTemplateText } from "../../form-engine/render/pdf/template-text.js";
import { resolvePrintSlot, type PrintSlotScope } from "../../form-engine/render/print/slot-text.js";
import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { collectIds } from "../../form-engine/builder/controller/controller-tree-shape.js";
import { renameReferencesInConfiguration } from "../../form-engine/builder/journey-designer/journey-config-rename.js";
import type { OutsideDocument } from "../../form-engine/core/localization/locale-documents.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";

/**
 * The names the renderer supplies in a `{{…}}` placeholder carry the `$` sigil no field's id
 * holds (#92): `{{$page}}`, `{{$row.qty}}`, `{{$host.role}}`. A bare name always reads a field, so
 * a field called `page` prints its answer, and the old spellings are reported as naming no field
 * with the `$` name they may mean.
 */

/* The controller harness of `builder-reference-gaps.test.ts`: the modes' blocks lent as outside documents. */
const def = (type: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition =>
  ({ type, version: "1.0.0", capabilities: [], ...extra }) as unknown as ComponentDefinition;

const DEFINITIONS = [
  def("form", { children: { slots: [{ id: "content", multiple: true }] } }),
  def("group", { children: { slots: [{ id: "content", multiple: true }] } }),
  def("container", { children: { slots: [{ id: "content", multiple: true }] } }),
  def("repeatingSection", { children: { slots: [{ id: "content", multiple: true }] } }),
  def("text")
];

/** A controller over `root`, with the modes' blocks lent as outside documents; `held` is what each block holds now. */
function harness(
  root: ComponentNode,
  blocks: { journeys?: unknown; pdf?: unknown },
  options: { translations?: unknown } = {}
) {
  const ctrl = new BuilderController({
    initialRoot: root,
    componentTypes: [{ type: "text", label: "Text" }],
    componentDefinitions: DEFINITIONS,
    localization: { defaultLocale: "en", supportedLocales: [{ code: "en" }, { code: "fr" }] },
    ...(options.translations !== undefined ? { translations: options.translations as never } : {})
  });
  const held: Record<string, { value: unknown }> = { journeys: { value: blocks.journeys }, pdf: { value: blocks.pdf } };
  const documents: OutsideDocument[] = Object.entries(held).map(([id, slot]) => ({
    id,
    read: () => slot.value,
    write: (value) => {
      slot.value = value;
    },
    texts: () => [],
    setDefaults: (value) => value
  }));
  ctrl.setOutsideDocuments(() => documents);
  // The modes follow a rename into their blocks as the shell has them follow it.
  ctrl.on("change", (event) => {
    const rename = event.renamed ?? event.renameStepped;
    if (rename && rename.from !== rename.to && held.journeys!.value !== undefined) {
      held.journeys!.value = renameReferencesInConfiguration(held.journeys!.value as never, rename.from, rename.to);
    }
    // As the PDF mode gives them: the form's ids, which tell a binding by id from one by a data key.
    const formIds = new Set(collectIds(ctrl.snapshot()));
    if (rename && rename.from !== rename.to && held.pdf!.value !== undefined) {
      const dataPath = event.renamed?.dataPath;
      held.pdf!.value = renamePdfLayoutConditions(
        held.pdf!.value as never,
        rename.from,
        rename.to,
        dataPath ? [dataPath] : undefined,
        formIds
      ).configuration;
    }
    if (event.dataMoved && event.dataMoved.length > 0 && held.pdf!.value !== undefined) {
      held.pdf!.value = renamePdfLayoutConditions(
        held.pdf!.value as never,
        "",
        "",
        [...event.dataMoved],
        formIds
      ).configuration;
    }
  });
  return { ctrl, held };
}

const SLOT: PrintSlotScope = {
  title: "Permit",
  date: "5 December 2026",
  values: { page: "a page answer", title: "a title answer", host: { role: "a field under host" }, name: "Ada" },
  hostContext: { role: "clerk" },
  receipt: { reference: "GC-1" }
};

describe("a print header or footer's $ names", () => {
  it("reads every $ keyword and prefix the printer supplies", () => {
    expect(resolvePrintSlot("{{$page}}/{{$pages}}", SLOT)).toEqual([
      { counter: "page" },
      { text: "/" },
      { counter: "pages" }
    ]);
    expect(resolvePrintSlot("{{$pageNumber}} of {{$pageCount}}", SLOT)).toEqual([
      { counter: "page" },
      { text: " of " },
      { counter: "pages" }
    ]);
    expect(resolvePrintSlot("{{$title}} · {{$date}}", SLOT)).toEqual([{ text: "Permit · 5 December 2026" }]);
    expect(resolvePrintSlot("Ref {{$receipt.reference}}", SLOT)).toEqual([{ text: "Ref GC-1" }]);
    expect(resolvePrintSlot("By {{ $host.role }}", SLOT)).toEqual([{ text: "By clerk" }]);
    // A `$` name the printer does not supply prints nothing.
    expect(resolvePrintSlot("{{$nothing}}", SLOT)).toBeUndefined();
  });

  it("reads a bare name as a field, whatever it spells", () => {
    expect(resolvePrintSlot("{{page}}", SLOT)).toEqual([{ text: "a page answer" }]);
    expect(resolvePrintSlot("{{title}}", SLOT)).toEqual([{ text: "a title answer" }]);
    expect(resolvePrintSlot("{{host.role}}", SLOT)).toEqual([{ text: "a field under host" }]);
    // No field at `pages`, `date` or `receipt.reference`: nothing, never the printer's value.
    expect(resolvePrintSlot("{{pages}} {{date}} {{receipt.reference}}", SLOT)).toBeUndefined();
  });
});

describe("a PDF text's $ names", () => {
  const context = {
    values: { page: "a page answer", row: { qty: "a field under row" }, items: [{ qty: 2 }], name: "Ada" },
    rowValues: { qty: 7 },
    ancestorValues: { orders: { ref: "O-9" } },
    hostContext: { role: "clerk", rowNumber: 3, rowIndex: 2, rowCount: 5 }
  };

  it("keeps the page counters as tokens and reads the row, ancestor and host scopes", () => {
    const rendered = renderTemplateText(
      "{{$page}} {{$pages}} {{$pageNumber}} {{$pageCount}}|{{$row.qty}}|{{$ancestor.orders.ref}}|{{$host.role}}|{{$rowNumber}} {{$rowIndex}} {{$rowCount}}",
      context
    );
    expect(rendered.segments.filter((segment) => segment.kind === "token")).toEqual([
      { kind: "token", token: "pageNumber" },
      { kind: "token", token: "pageCount" },
      { kind: "token", token: "pageNumber" },
      { kind: "token", token: "pageCount" }
    ]);
    expect(rendered.text).toBe("{{$page}} {{$pages}} {{$pageNumber}} {{$pageCount}}|7|O-9|clerk|3 2 5");
    expect(rendered.unresolved).toEqual([]);
  });

  it("reads a bare name from the form alone, and the old spellings as fields", () => {
    const rendered = renderTemplateText("{{page}}|{{row.qty}}|{{rowNumber}}|{{host.role}}|{{$receipt.x}}", context);
    expect(rendered.segments.some((segment) => segment.kind === "token")).toBe(false);
    expect(rendered.text).toBe("a page answer|a field under row|||");
    expect(rendered.unresolved).toEqual(["rowNumber", "host.role", "$receipt.x"]);
  });

  it("formats a $row placeholder through the caller with the name as written", () => {
    const seen: string[] = [];
    renderTemplateText("{{$row.qty}} {{name}}", {
      ...context,
      formatPath: (path) => {
        seen.push(path);
        return undefined;
      }
    });
    expect(seen).toEqual(["$row.qty", "name"]);
  });
});

describe("the namespace's helpers", () => {
  it("tells a $ name from a field and suggests the $ spelling of an old word", () => {
    expect(isRendererPlaceholder("$page")).toBe(true);
    expect(isRendererPlaceholder("page")).toBe(false);
    for (const word of [
      "page",
      "pages",
      "pageNumber",
      "pageCount",
      "rowNumber",
      "rowIndex",
      "rowCount",
      "title",
      "date"
    ]) {
      expect(rendererSpellingOf(word)).toBe(`$${word}`);
    }
    expect(rendererSpellingOf("row.qty")).toBe("$row.qty");
    expect(rendererSpellingOf("host.role")).toBe("$host.role");
    expect(rendererSpellingOf("receipt.reference")).toBe("$receipt.reference");
    expect(rendererSpellingOf("ancestor.orders.ref")).toBe("$ancestor.orders.ref");
    expect(rendererSpellingOf("firstName")).toBeUndefined();
    expect(rendererSpellingOf("row")).toBeUndefined();
    expect(rendererSpellingOf("$page")).toBeUndefined();
  });
});

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "name", type: "text", configuration: {} },
      {
        id: "items",
        type: "repeatingSection",
        configuration: {},
        collection: { collectionPath: "items" },
        children: { content: [{ id: "sku", type: "text", configuration: {} }] }
      }
    ]
  }
};

const letter = (texts: { inner: string; outer: string }): PdfGeneratedLayout => ({
  id: "letter",
  kind: "generated",
  name: "Letter",
  root: {
    id: "document",
    type: "pdf-document",
    configuration: {},
    children: {
      body: [
        { id: "outer", type: "pdf-text", configuration: { text: texts.outer } },
        {
          id: "rep",
          type: "pdf-repeat",
          configuration: { collectionPath: "items" },
          children: { body: [{ id: "inner", type: "pdf-text", configuration: { text: texts.inner } }] }
        }
      ],
      header: [],
      footer: []
    }
  }
});

const nodeText = (configuration: PdfConfiguration, id: string): unknown => {
  const find = (node: ComponentNode): ComponentNode | undefined =>
    node.id === id
      ? node
      : Object.values(node.children ?? {})
          .flat()
          .map(find)
          .find((found) => found !== undefined);
  return (find((configuration.layouts![0] as PdfGeneratedLayout).root)!.configuration as { text: unknown }).text;
};

describe("reporting a placeholder that names no field", () => {
  it("suggests the $ spelling of an old word in the layouts overview's problems", () => {
    const configuration: PdfConfiguration = {
      layouts: [letter({ inner: "{{row.sku}} {{$row.sku}}", outer: "Page {{page}} of {{$pages}} {{name}} {{nobody}}" })]
    };
    expect(missingLayoutBindings(FORM, configuration)).toEqual([
      { layoutId: "letter", name: "page", placeholder: "page", suggestion: "$page" },
      { layoutId: "letter", name: "nobody" },
      { layoutId: "letter", name: "row", placeholder: "row.sku", suggestion: "$row.sku" }
    ]);
    // A field named `page` is what `{{page}}` reads: no problem.
    const withPage: ComponentNode = {
      ...FORM,
      children: { content: [...FORM.children!.content!, { id: "page", type: "text", configuration: {} }] }
    };
    expect(missingLayoutBindings(withPage, configuration).map((binding) => binding.name)).toEqual(["nobody", "row"]);
  });

  it("suggests the $ spelling of an old word under a print header or footer", () => {
    const root: ComponentNode = {
      ...FORM,
      configuration: { print: { header: { start: "{{title}} {{name}}" }, footer: { end: "{{page}} / {{$pages}}" } } }
    };
    expect(missingPrintSlotBindings(root)).toEqual([
      { band: "header", slot: "start", name: "title", suggestion: "$title" },
      { band: "footer", slot: "end", name: "page", suggestion: "$page" }
    ]);
  });
});

describe("a rename and placeholders", () => {
  it("rewrites bare paths, whatever they spell, and never a $ name", () => {
    expect(renamePlaceholderPaths("{{page}} {{$page}} {{ page.x }}", "page", "pg")).toBe("{{pg}} {{$page}} {{ pg.x }}");
    expect(renamePlaceholderPaths("{{host.role}} {{$host.role}}", "host", "office")).toBe(
      "{{office.role}} {{$host.role}}"
    );
    expect(renamePlaceholderPaths("{{row.qty}} {{$row.row}}", "row", "line")).toBe("{{line.qty}} {{$row.row}}");
    // An enclosing entry's collection path follows; its key within the entry is the entry's own.
    expect(renamePlaceholderPaths("{{$ancestor.orders.ref}}", "orders", "purchases")).toBe(
      "{{$ancestor.purchases.ref}}"
    );
    expect(renamePlaceholderPaths("{{$ancestor.orders.ref}}", "ref", "code")).toBe("{{$ancestor.orders.ref}}");
  });

  it("follows a row key's move into {{$row.<key>}} inside the repeat over that collection only", () => {
    const configuration: PdfConfiguration = {
      layouts: [letter({ inner: "{{$row.sku}} {{ $row.sku.x }} {{$row.skuish}}", outer: "{{$row.sku}} {{name}}" })]
    };
    const moved = renamePdfLayoutConditions(configuration, "sku", "code", [
      { from: "items[].sku", to: "items[].code" }
    ]);
    expect(nodeText(moved.configuration, "inner")).toBe("{{$row.code}} {{ $row.code.x }} {{$row.skuish}}");
    // Outside the repeat, `$row.` reads no row of `items`.
    expect(nodeText(moved.configuration, "outer")).toBe("{{$row.sku}} {{name}}");
    // A move in another collection leaves it.
    const other = renamePdfLayoutConditions(configuration, "sku", "code", [
      { from: "lines[].sku", to: "lines[].code" }
    ]);
    expect(nodeText(other.configuration, "inner")).toBe("{{$row.sku}} {{ $row.sku.x }} {{$row.skuish}}");
  });

  it("follows a row field's rename into the layout and its translation, and one Undo takes both back", () => {
    const pdf: PdfConfiguration = {
      layouts: [letter({ inner: "Item {{$row.sku}}", outer: "{{name}}" })]
    };
    const translations = {
      fr: {
        pdf: {
          letter: {
            nodes: {
              inner: { text: { text: "Article {{$row.sku}}", source: sourceHash("Item {{$row.sku}}") } },
              outer: { text: { text: "{{name}} !", source: sourceHash("{{name}}") } }
            }
          }
        }
      }
    };
    const { ctrl, held } = harness(FORM, { pdf }, { translations });
    ctrl.renameId("sku", "code");
    expect(nodeText(held.pdf!.value as PdfConfiguration, "inner")).toBe("Item {{$row.code}}");
    const fr = (): unknown => (ctrl.translations() as { fr: { pdf: unknown } }).fr.pdf;
    expect(fr()).toEqual({
      letter: {
        nodes: {
          inner: { text: { text: "Article {{$row.code}}", source: sourceHash("Item {{$row.code}}") } },
          outer: { text: { text: "{{name}} !", source: sourceHash("{{name}}") } }
        }
      }
    });
    ctrl.undo();
    expect(fr()).toEqual(translations.fr.pdf);
  });

  it("rewrites a field's bare placeholder in a translation, and leaves the $ names", () => {
    const pdf: PdfConfiguration = { layouts: [letter({ inner: "", outer: "{{page}} / {{$page}}" })] };
    const page: ComponentNode = {
      ...FORM,
      children: { content: [...FORM.children!.content!, { id: "page", type: "text", configuration: {} }] }
    };
    const translations = {
      fr: { pdf: { letter: { nodes: { outer: { text: { text: "{{page}} sur {{$page}}", source: "stale" } } } } } }
    };
    const { ctrl, held } = harness(page, { pdf }, { translations });
    ctrl.renameId("page", "folio");
    expect(nodeText(held.pdf!.value as PdfConfiguration, "outer")).toBe("{{folio}} / {{$page}}");
    expect(ctrl.translations()).toEqual({
      fr: { pdf: { letter: { nodes: { outer: { text: { text: "{{folio}} sur {{$page}}", source: "stale" } } } } } }
    });
  });
});

describe("the template designer's note on a fill", () => {
  const inspection: PdfTemplateInfo = {
    pageCount: 1,
    pages: [{ index: 1, width: 600, height: 800 }],
    fields: [
      {
        name: "Greeting",
        kind: "text",
        page: 1,
        rect: { x: 1, y: 1, width: 100, height: 20 },
        readOnly: false,
        required: false
      }
    ],
    hasXfa: false,
    encrypted: false
  } as unknown as PdfTemplateInfo;
  const layout = (text: string): PdfTemplateLayout =>
    ({
      id: "paper",
      kind: "template",
      name: "Paper",
      template: { storage: "url", name: "p.pdf", type: "application/pdf", size: 1, ref: "/p.pdf" },
      fields: [{ pdfField: "Greeting", source: { kind: "template", text } }]
    }) as unknown as PdfTemplateLayout;

  const notesOf = (text: string): { notes: string[]; missing: Map<string, string> } => {
    const designer = createPdfTemplateDesigner({ layout: layout(text), inspection, formRoot: FORM });
    const tree = designer.builderOptions.initialRoot as ComponentNode;
    const id = designer.widgetIdFor("Greeting")!;
    const find = (node: ComponentNode): ComponentNode | undefined =>
      node.id === id
        ? node
        : Object.values(node.children ?? {})
            .flat()
            .map(find)
            .find((found) => found !== undefined);
    const widget = find(tree)!;
    return {
      notes: designer.notesFor(widget, tree, id).map((note) => note.message),
      missing: designer.missingSourcesOf(tree)
    };
  };

  it("marks a fill whose placeholder names no field, with the $ name an old word may mean", () => {
    const { notes, missing } = notesOf("Hi {{name}} {{nobody}}, page {{page}} of {{$pages}}");
    expect(notes.join(" ")).toContain("{{nobody}}");
    expect(notes.join(" ")).toContain("{{page}} names no field; the PDF's own name is {{$page}}");
    expect(missing.get("Greeting")).toBe("{{nobody}}");
  });

  it("says nothing of a fill whose placeholders all name a field or the PDF's own", () => {
    const { notes, missing } = notesOf("Hi {{name}}, page {{$page}}");
    expect(notes.filter((note) => note.includes("{{"))).toEqual([]);
    expect(missing.has("Greeting")).toBe(false);
  });
});
