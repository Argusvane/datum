import { describe, expect, it } from "vitest";

import { BuilderController, dependentLines } from "../../form-engine/builder/controller/builder-controller.js";
import { collectIds } from "../../form-engine/builder/controller/controller-tree-shape.js";
import { renameReferencesInConfiguration } from "../../form-engine/builder/journey-designer/journey-config-rename.js";
import { renamePlaceholderPaths } from "../../form-engine/builder/formula/rename.js";
import { missingLayoutBindings } from "../../form-engine/builder/pdf-designer/layout-bindings.js";
import { renamePdfLayoutConditions } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import { followRenameInTemplateTree } from "../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import { missingPrintSlotBindings } from "../../form-engine/builder/print/print-slot-bindings.js";
import { describeDelete } from "../../form-engine/builder/web-component/panels/panel-shared.js";
import { deleteConfirmHtml } from "../../form-engine/builder/web-component/builder-shared.js";
import type { FormTestConfiguration } from "../../form-engine/core/form-tests/form-test-types.js";
import { sourceHash } from "../../form-engine/core/localization/translations.js";
import type { OutsideDocument } from "../../form-engine/core/localization/locale-documents.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * The places one reader of a reference followed and another missed, held together through the
 * paths an author takes: the controller's rename, its remove with and without "Also remove
 * references", the delete prompt's lines, and Undo and Redo of each.
 */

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
export function harness(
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

const form = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "amount", type: "text", configuration: { label: "Amount" } },
      { id: "other", type: "text", configuration: { label: "Other" } }
    ]
  }
});

const tree = (path: string): unknown => ({
  kind: "binary",
  operator: "gt",
  left: { kind: "path", path },
  right: { kind: "literal", value: 1 }
});

describe("journey conditions: one scoping rule, trees and formulas alike", () => {
  const journeys = (): unknown => ({
    journeys: [
      {
        id: "apply",
        name: "Apply",
        pages: [
          {
            id: "one",
            title: "Start",
            components: [
              {
                id: "kept",
                type: "text",
                configuration: { label: "Kept" },
                rules: { visibleWhen: tree("amount"), requiredWhen: "row.amount = 1" }
              },
              { id: "sum", type: "journey-value", configuration: { to: "other", value: "amount + 1" } }
            ],
            routes: [{ when: tree("amount"), to: "two" }, { when: "ancestor.amount > 1", to: "two" }, { to: "two" }]
          },
          { id: "two", components: ["other"] }
        ]
      }
    ]
  });

  it("lists a condition stored as an expression tree among a delete's dependents, and clears it with one Undo", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() });
    const before = JSON.stringify(held.journeys!.value);
    const listed = ctrl
      .dependentsOf("amount")
      .map((entry) => entry.kind === "journey" && `${entry.pageId}:${entry.where}`);
    expect(listed).toEqual(["one:rule", "one:route"]);
    ctrl.remove("amount", { removeReferences: true });
    const page = (
      held.journeys!.value as { journeys: Array<{ pages: Array<{ components: unknown[]; routes?: unknown[] }> }> }
    ).journeys[0]!.pages[0]!;
    // The tree's condition goes; the scoped text, which reads no answer, stays.
    expect((page.components[0] as { rules?: unknown }).rules).toEqual({ requiredWhen: "row.amount = 1" });
    expect(page.routes).toEqual([{ when: "ancestor.amount > 1", to: "two" }, { to: "two" }]);
    ctrl.undo();
    expect(JSON.stringify(held.journeys!.value)).toBe(before);
    ctrl.redo();
    expect(page.routes).toEqual([{ when: "ancestor.amount > 1", to: "two" }, { to: "two" }]);
  });

  it("renames neither a `row.` nor an `ancestor.` read in a condition's formula, as it never did in a tree", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() });
    ctrl.renameId("amount", "total");
    const page = (
      held.journeys!.value as {
        journeys: Array<{ pages: Array<{ components: Array<{ rules?: unknown }>; routes: unknown[] }> }>;
      }
    ).journeys[0]!.pages[0]!;
    expect(page.components[0]!.rules).toEqual({ visibleWhen: tree("total"), requiredWhen: "row.amount = 1" });
    expect(page.routes).toEqual([
      { when: tree("total"), to: "two" },
      { when: "ancestor.amount > 1", to: "two" },
      { to: "two" }
    ]);
  });

  it("keeps a worked-out value whose formula spells a form component: it reads the page's own fields, so a delete neither lists nor drops it", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() });
    expect(ctrl.dependentsOf("amount").some((entry) => entry.kind === "journey" && entry.where === "value")).toBe(
      false
    );
    ctrl.remove("amount", { removeReferences: true });
    const components = (
      held.journeys!.value as { journeys: Array<{ pages: Array<{ components: Array<{ id: string }> }> }> }
    ).journeys[0]!.pages[0]!.components;
    expect(components.map((entry) => entry.id)).toEqual(["kept", "sum"]);
    // Its target still lists it, worded as what it is.
    expect(dependentLines(ctrl.dependentsOf("other"))).toContain(
      "Journey “Apply”, step “Start” works out a value into it"
    );
  });
});

const generated = (body: unknown[]): unknown => ({
  layouts: [
    {
      id: "letter",
      kind: "generated",
      name: "Letter",
      root: { id: "document", type: "pdf-document", configuration: {}, children: { body } }
    }
  ]
});
const bodyOf = (pdf: unknown): Array<{ id: string; configuration: Record<string, unknown> }> =>
  (pdf as { layouts: Array<{ root: { children: { body: never[] } } }> }).layouts[0]!.root.children.body;

describe("a PDF text block's computed words (its expression tree)", () => {
  const pdf = (): unknown =>
    generated([
      {
        id: "sum",
        type: "pdf-text",
        configuration: {
          text: "Total",
          expression: {
            kind: "binary",
            operator: "add",
            left: { kind: "path", path: "amount" },
            right: { kind: "literal", value: 1 }
          }
        }
      },
      { id: "keep", type: "pdf-text", configuration: { text: "Other", expression: tree("other") } }
    ]);

  it("is listed among a delete's dependents, worded as a computed text", () => {
    const { ctrl } = harness(form(), { pdf: pdf() });
    const found = ctrl.dependentsOf("amount");
    expect(found).toEqual([
      { kind: "pdf", layoutId: "letter", layoutName: "Letter", where: "expression", detail: "sum" }
    ]);
    expect(dependentLines(found)).toEqual([
      "PDF layout “Letter”: the computed text of sum reads it, and will print blank"
    ]);
  });

  it("is cleared with the references, so the block prints its own text again, and comes back with one Undo", () => {
    const { ctrl, held } = harness(form(), { pdf: pdf() });
    const before = JSON.stringify(held.pdf!.value);
    ctrl.remove("amount", { removeReferences: true });
    expect(bodyOf(held.pdf!.value).map((node) => node.configuration)).toEqual([
      { text: "Total" },
      { text: "Other", expression: tree("other") }
    ]);
    ctrl.undo();
    expect(JSON.stringify(held.pdf!.value)).toBe(before);
    ctrl.redo();
    expect(bodyOf(held.pdf!.value)[0]!.configuration).toEqual({ text: "Total" });
  });
});

describe("a Check answers step's wording of a row", () => {
  const journeys = (): unknown => ({
    journeys: [
      {
        id: "apply",
        name: "Apply",
        pages: [
          { id: "start", title: "Start", components: ["other"] },
          { id: "check", title: "Check", kind: "review", review: { labels: { amount: "How much", other: "Else" } } }
        ]
      }
    ]
  });
  const translations = (): unknown => ({
    fr: {
      components: { amount: { label: { text: "Montant", source: "h" } } },
      journeys: {
        apply: {
          pages: {
            check: {
              review: { labels: { amount: { text: "Combien", source: "h" }, other: { text: "Autre", source: "h" } } }
            }
          }
        }
      }
    }
  });
  const labelsOf = (held: { value: unknown }): unknown =>
    (held.value as { journeys: Array<{ pages: Array<{ review?: { labels: unknown } }> }> }).journeys[0]!.pages[1]!
      .review!.labels;

  it("is listed among a delete's dependents", () => {
    const { ctrl } = harness(form(), { journeys: journeys() }, { translations: translations() });
    const found = ctrl.dependentsOf("amount");
    expect(found).toEqual([
      { kind: "journey", journeyId: "apply", journeyName: "Apply", pageId: "check", pageName: "Check", where: "label" }
    ]);
    expect(dependentLines(found)).toEqual(["Journey “Apply”, step “Check” words its row on Check answers"]);
  });

  it("is cleared with the references, its translations with it, and both come back with one Undo", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() }, { translations: translations() });
    const journeysBefore = JSON.stringify(held.journeys!.value);
    const translationsBefore = JSON.stringify(ctrl.translations());
    ctrl.remove("amount", { removeReferences: true });
    expect(labelsOf(held.journeys!)).toEqual({ other: "Else" });
    expect(ctrl.translations()).toEqual({
      fr: {
        journeys: { apply: { pages: { check: { review: { labels: { other: { text: "Autre", source: "h" } } } } } } }
      }
    });
    ctrl.undo();
    expect(JSON.stringify(held.journeys!.value)).toBe(journeysBefore);
    expect(JSON.stringify(ctrl.translations())).toBe(translationsBefore);
    ctrl.redo();
    expect(labelsOf(held.journeys!)).toEqual({ other: "Else" });
    expect(Object.keys((ctrl.translations() as { fr: Record<string, unknown> }).fr)).toEqual(["journeys"]);
  });

  it("stays, with its translations, when the references are kept", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() }, { translations: translations() });
    ctrl.remove("amount");
    expect(labelsOf(held.journeys!)).toEqual({ amount: "How much", other: "Else" });
    expect((ctrl.translations() as { fr: { journeys: unknown } }).fr.journeys).toEqual(
      (translations() as { fr: { journeys: unknown } }).fr.journeys
    );
  });
});

describe("the printed form's header and footer", () => {
  const printed = (): ComponentNode => ({
    ...form(),
    configuration: {
      print: {
        header: { start: "Ref {{ amount }} for {{other}}", end: "{{$date}}" },
        footer: { start: "Amount: {{amount}}", end: "{{$page}}/{{$pages}}" }
      }
    },
    children: {
      content: [
        { id: "amount", type: "text", configuration: { label: "Amount", dataKey: "amt" } },
        { id: "other", type: "text", configuration: { label: "Other" } },
        {
          id: "grp",
          type: "container",
          configuration: { label: "Group" },
          children: { content: [{ id: "inner", type: "text", configuration: {} }] }
        }
      ]
    }
  });
  // A slot reads answers by value path: `amount` stores its answer at `amt`.
  const byPath = (): ComponentNode => {
    const root = printed();
    (root.configuration as { print: { header: { start: string }; footer: { start: string } } }).print.header.start =
      "Ref {{ amt }} for {{other}}";
    (root.configuration as { print: { header: { start: string }; footer: { start: string } } }).print.footer.start =
      "Amount: {{amt}} {{grp.inner}}";
    return root;
  };
  const translations = (root: ComponentNode): unknown => {
    const print = (root.configuration as { print: { header: { start: string }; footer: { start: string } } }).print;
    return {
      fr: {
        form: {
          print: {
            header: { start: { text: "Réf. {{amt}} pour {{other}}", source: sourceHash(print.header.start) } },
            footer: { start: { text: "Montant : {{amt}}", source: sourceHash(print.footer.start) } }
          }
        }
      }
    };
  };
  const printOf = (ctrl: BuilderController): unknown => (ctrl.snapshot().configuration as { print?: unknown }).print;

  it("is listed among a delete's dependents by the value paths it reads, once per band", () => {
    const { ctrl } = harness(byPath(), {});
    expect(ctrl.dependentsOf("amount")).toEqual([
      { kind: "print", band: "header" },
      { kind: "print", band: "footer" }
    ]);
    expect(dependentLines(ctrl.dependentsOf("grp"))).toEqual([
      "The printed form's footer writes it as a placeholder, which will print blank"
    ]);
    // `{{amount}}` reads no answer: the field stores its answer at `amt`.
    expect(harness(printed(), {}).ctrl.dependentsOf("amount")).toEqual([]);
  });

  it("loses the placeholders with the references, a slot left with none goes, its translations follow, and one Undo brings all back", () => {
    const root = byPath();
    const { ctrl } = harness(root, {}, { translations: translations(root) });
    const before = JSON.stringify({ print: printOf(ctrl), translations: ctrl.translations() });
    ctrl.remove("amount", { removeReferences: true });
    // The header keeps its other placeholder; the footer's start, with the field's alone, would print its words even with no answer: it goes.
    expect(printOf(ctrl)).toEqual({
      header: { start: "Ref  for {{other}}", end: "{{$date}}" },
      footer: { start: "Amount:  {{grp.inner}}", end: "{{$page}}/{{$pages}}" }
    });
    const fr = ctrl.translations() as {
      fr: { form: { print: { header: { start: { text: string; source: string } }; footer?: unknown } } };
    };
    // A translation as fresh as its default stays fresh.
    expect(fr.fr.form.print.header.start).toEqual({
      text: "Réf.  pour {{other}}",
      source: sourceHash("Ref  for {{other}}")
    });
    expect(fr.fr.form.print.footer).toBeUndefined();
    ctrl.undo();
    expect(JSON.stringify({ print: printOf(ctrl), translations: ctrl.translations() })).toBe(before);
    ctrl.redo();
    expect((printOf(ctrl) as { header: unknown }).header).toEqual({ start: "Ref  for {{other}}", end: "{{$date}}" });
  });

  it("names the value paths its placeholders read that the form has no field at", () => {
    const root = byPath();
    expect(missingPrintSlotBindings(root)).toEqual([]);
    const { ctrl } = harness(root, {});
    ctrl.remove("grp");
    expect(missingPrintSlotBindings(ctrl.snapshot())).toEqual([{ band: "footer", slot: "start", name: "grp.inner" }]);
    expect(missingPrintSlotBindings(printed())).toEqual([
      { band: "header", slot: "start", name: "amount" },
      { band: "footer", slot: "start", name: "amount" }
    ]);
  });
});

describe("a PDF text's translations", () => {
  const pdf = (): unknown => ({
    layouts: [
      {
        id: "letter",
        kind: "generated",
        name: "Letter",
        root: {
          id: "document",
          type: "pdf-document",
          configuration: {},
          children: {
            body: [{ id: "hello", type: "pdf-text", configuration: { text: "Dear {{amount}} and {{other}}" } }]
          }
        }
      },
      {
        id: "official",
        kind: "template",
        name: "Official",
        template: { kind: "inline", base64: "" },
        fields: [{ pdfField: "Name", source: { kind: "template", text: "{{amount}}!" } }]
      }
    ]
  });
  const translations = (): unknown => ({
    fr: {
      pdf: {
        letter: {
          nodes: {
            hello: {
              text: { text: "Cher {{amount}} et {{other}}", source: sourceHash("Dear {{amount}} and {{other}}") }
            }
          }
        },
        official: { fields: { Name: { text: { text: "{{ amount }} !", source: "stale" } } } }
      }
    }
  });
  const fr = (ctrl: BuilderController): unknown => (ctrl.translations() as { fr: { pdf: unknown } }).fr.pdf;

  it("follows a rename, a fresh one staying fresh, and one Undo takes it back", () => {
    const { ctrl } = harness(form(), { pdf: pdf() }, { translations: translations() });
    ctrl.renameId("amount", "total");
    expect(fr(ctrl)).toEqual({
      letter: {
        nodes: {
          hello: { text: { text: "Cher {{total}} et {{other}}", source: sourceHash("Dear {{total}} and {{other}}") } }
        }
      },
      official: { fields: { Name: { text: { text: "{{ total }} !", source: "stale" } } } }
    });
    ctrl.undo();
    expect(fr(ctrl)).toEqual((translations() as { fr: { pdf: unknown } }).fr.pdf);
    ctrl.redo();
    expect(
      (fr(ctrl) as { letter: { nodes: { hello: { text: { text: string } } } } }).letter.nodes.hello.text.text
    ).toBe("Cher {{total}} et {{other}}");
  });

  it("follows a move of the field's data", () => {
    const { ctrl } = harness(form(), { pdf: pdf() }, { translations: translations() });
    ctrl.setProperty("amount", "dataKey", "amt");
    expect(
      (fr(ctrl) as { letter: { nodes: { hello: { text: { text: string; source: string } } } } }).letter.nodes.hello.text
    ).toEqual({ text: "Cher {{amt}} et {{other}}", source: sourceHash("Dear {{amt}} and {{other}}") });
    ctrl.undo();
    expect(fr(ctrl)).toEqual((translations() as { fr: { pdf: unknown } }).fr.pdf);
  });

  it("loses the placeholder with the references, as its default does, and one Undo brings it back", () => {
    const { ctrl } = harness(form(), { pdf: pdf() }, { translations: translations() });
    ctrl.remove("amount", { removeReferences: true });
    expect(fr(ctrl)).toEqual({
      letter: { nodes: { hello: { text: { text: "Cher  et {{other}}", source: sourceHash("Dear  and {{other}}") } } } },
      official: { fields: { Name: { text: { text: " !", source: "stale" } } } }
    });
    ctrl.undo();
    expect(fr(ctrl)).toEqual((translations() as { fr: { pdf: unknown } }).fr.pdf);
  });
});

describe("a journey the journeys' reader refuses", () => {
  // Two pages share an id: the reader refuses the journey until the author fixes it.
  const journeys = (): unknown => ({
    journeys: [
      {
        id: "broken",
        name: "Broken",
        pages: [
          { id: "p", title: "P", components: ["amount"], routes: [{ when: "amount > 1", to: "p" }] },
          { id: "p", components: ["other"] }
        ]
      }
    ]
  });

  it("follows a rename as a delete reads it, so fixing it later finds no stale id", () => {
    const { ctrl, held } = harness(form(), { journeys: journeys() });
    expect(ctrl.dependentsOf("amount").map((entry) => entry.kind === "journey" && entry.where)).toEqual([
      "question",
      "route"
    ]);
    ctrl.renameId("amount", "total");
    expect((held.journeys!.value as { journeys: Array<{ pages: unknown[] }> }).journeys[0]!.pages[0]).toEqual({
      id: "p",
      title: "P",
      components: ["total"],
      routes: [{ when: "total > 1", to: "p" }]
    });
    expect(ctrl.dependentsOf("total").map((entry) => entry.kind === "journey" && entry.where)).toEqual([
      "question",
      "route"
    ]);
    ctrl.undo();
    expect(held.journeys!.value).toEqual(journeys());
  });
});

describe("a PDF text's `{{$ancestor.…}}` placeholder", () => {
  // A repeat inside a repeat: the inner text reads the outer entry, filed under the outer repeat's collection path.
  const sections = (): ComponentNode => ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "orders",
          type: "repeatingSection",
          configuration: { label: "Orders" },
          collection: { itemFields: ["ref", "lines"] },
          children: {
            content: [
              { id: "ref", type: "text", configuration: {} },
              {
                id: "lines",
                type: "repeatingSection",
                configuration: {},
                collection: { collectionPath: "lines" },
                children: { content: [{ id: "sku", type: "text", configuration: {} }] }
              }
            ]
          }
        }
      ]
    }
  });
  const pdf = (): unknown =>
    generated([
      {
        id: "outer",
        type: "pdf-repeat",
        configuration: { collectionPath: "orders" },
        children: {
          body: [
            {
              id: "inner",
              type: "pdf-repeat",
              configuration: { collectionPath: "lines" },
              children: {
                body: [{ id: "t", type: "pdf-text", configuration: { text: "{{$ancestor.orders.ref}}: {{$row.sku}}" } }]
              }
            }
          ]
        }
      }
    ]);
  const textOf = (held: { value: unknown }): unknown => {
    const outer = bodyOf(held.value)[0] as unknown as {
      configuration: unknown;
      children: { body: Array<{ children: { body: Array<{ configuration: { text: unknown } }> } }> };
    };
    return [outer.configuration, outer.children.body[0]!.children.body[0]!.configuration.text];
  };

  it("follows the outer repeat's collection through a rename, as the repeat's binding does, and back with Undo", () => {
    const { ctrl, held } = harness(sections(), { pdf: pdf() });
    ctrl.renameId("orders", "purchases");
    expect(textOf(held.pdf!)).toEqual([{ collectionPath: "purchases" }, "{{$ancestor.purchases.ref}}: {{$row.sku}}"]);
    ctrl.undo();
    expect(textOf(held.pdf!)).toEqual([{ collectionPath: "orders" }, "{{$ancestor.orders.ref}}: {{$row.sku}}"]);
    ctrl.redo();
    expect(textOf(held.pdf!)).toEqual([{ collectionPath: "purchases" }, "{{$ancestor.purchases.ref}}: {{$row.sku}}"]);
  });

  it("follows a move of the collection's data by the move, as the repeat's binding does", () => {
    expect(
      renamePlaceholderPaths("{{$ancestor.orders.ref}} {{$ancestor.ordersx.ref}}", "", "", [
        { from: "orders", to: "bought" }
      ])
    ).toBe("{{$ancestor.bought.ref}} {{$ancestor.ordersx.ref}}");
  });

  it("is listed by a delete of the outer collection, as it is followed by its rename", () => {
    const { ctrl } = harness(sections(), { pdf: pdf() });
    expect(
      ctrl.dependentsOf("orders").map((entry) => entry.kind === "pdf" && `${entry.where}:${entry.detail}`)
    ).toEqual(["node:outer", "node:inner", "text:t"]);
  });
});

describe("a PDF field's and a template source's component id, as the renderer resolves them", () => {
  // `grp` scopes its field's data: `inner` keeps its answer at `grp.inner`.
  const scoped = (): ComponentNode => ({
    ...form(),
    children: {
      content: [
        { id: "amount", type: "text", configuration: { label: "Amount" } },
        {
          id: "grp",
          type: "container",
          configuration: { label: "Group" },
          children: { content: [{ id: "inner", type: "text", configuration: {} }] }
        }
      ]
    }
  });
  const pdf = (): unknown => ({
    layouts: [
      {
        id: "letter",
        kind: "generated",
        name: "Letter",
        root: {
          id: "document",
          type: "pdf-document",
          configuration: {},
          children: {
            body: [
              { id: "byPath", type: "pdf-field", configuration: { componentId: "grp.inner" } },
              { id: "part", type: "pdf-field", configuration: { componentId: "amount.first" } },
              { id: "byId", type: "pdf-field", configuration: { componentId: "amount" } }
            ]
          }
        }
      },
      {
        id: "official",
        kind: "template",
        name: "Official",
        template: { kind: "inline", base64: "" },
        fields: [
          { pdfField: "A", source: { kind: "component", componentId: "amount.first" } },
          { pdfField: "B", source: { kind: "component", componentId: "amount" } }
        ]
      }
    ]
  });
  const ids = (held: { value: unknown }): unknown[] => bodyOf(held.value).map((node) => node.configuration.componentId);

  it("a field's id names a component by its id or its value path, exactly: the missing check, the delete and a move of data agree", () => {
    const { ctrl, held } = harness(scoped(), { pdf: pdf() });
    // `grp.inner` resolves (a value path); `amount.first` names no component and no value path.
    expect(missingLayoutBindings(ctrl.snapshot(), held.pdf!.value as never)).toEqual([
      { layoutId: "letter", name: "amount.first" },
      { layoutId: "official", name: "amount.first" }
    ]);
    expect(
      ctrl.dependentsOf("amount").map((entry) => entry.kind === "pdf" && `${entry.where}:${entry.detail}`)
    ).toEqual(["node:byId", "field:B"]);
    expect(ctrl.dependentsOf("inner").map((entry) => entry.kind === "pdf" && `${entry.where}:${entry.detail}`)).toEqual(
      ["node:byPath"]
    );
    // A move of the field's data takes the value path with it.
    ctrl.setProperty("grp", "dataKey", "g");
    expect(ids(held.pdf!)).toEqual(["g.inner", "amount.first", "amount"]);
    ctrl.undo();
    expect(ids(held.pdf!)).toEqual(["grp.inner", "amount.first", "amount"]);
  });

  it("a field bound by a bare data key: the delete, the missing check and a move of data read it as the renderer does, an id first", () => {
    // `price` keeps its answer at `amt`; `fee` keeps its answer at `rate`, which is also the id of
    // another field, so a binding `rate` prints the field `rate` (`PdfModelIndex.named`).
    const keyed = (): ComponentNode => ({
      ...form(),
      children: {
        content: [
          { id: "price", type: "text", configuration: { label: "Price", dataKey: "amt" } },
          { id: "rate", type: "text", configuration: { label: "Rate", dataKey: "r" } },
          { id: "fee", type: "text", configuration: { label: "Fee", dataKey: "rate" } }
        ]
      }
    });
    const bound = (): unknown =>
      generated([
        { id: "byKey", type: "pdf-field", configuration: { componentId: "amt" } },
        { id: "byId", type: "pdf-field", configuration: { componentId: "rate" } }
      ]);
    const nodes = (ctrl: BuilderController, id: string): unknown[] =>
      ctrl.dependentsOf(id).map((entry) => entry.kind === "pdf" && `${entry.where}:${entry.detail}`);
    const { ctrl, held } = harness(keyed(), { pdf: bound() });
    expect(missingLayoutBindings(ctrl.snapshot(), held.pdf!.value as never)).toEqual([]);
    expect(nodes(ctrl, "price")).toEqual(["node:byKey"]);
    expect(nodes(ctrl, "rate")).toEqual(["node:byId"]);
    // `fee`'s data is at `rate`, but the binding names the field whose id it is.
    expect(nodes(ctrl, "fee")).toEqual([]);
    ctrl.remove("fee", { removeReferences: true });
    expect(ids(held.pdf!)).toEqual(["amt", "rate"]);
    ctrl.undo();
    // A move of `price`'s data takes the binding with it; one of `fee`'s leaves the id alone.
    ctrl.setProperty("price", "dataKey", "cost");
    ctrl.setProperty("fee", "dataKey", "charge");
    expect(ids(held.pdf!)).toEqual(["cost", "rate"]);
    expect(missingLayoutBindings(ctrl.snapshot(), held.pdf!.value as never)).toEqual([]);
    ctrl.undo();
    ctrl.undo();
    expect(ids(held.pdf!)).toEqual(["amt", "rate"]);
    ctrl.redo();
    expect(ids(held.pdf!)).toEqual(["cost", "rate"]);
  });

  it("a template source's id follows a rename only as the whole id, in the catalog and in an open template designer alike", () => {
    const template = (pdf() as { layouts: Array<{ fields: unknown[] }> }).layouts[1]!.fields;
    const designer = new BuilderController({
      initialRoot: {
        id: "template",
        type: "pdf-template",
        configuration: {},
        children: {
          widgets: template.map((entry, at) => ({
            id: `widget_${at}`,
            type: "pdf-widget",
            configuration: structuredClone(entry) as Record<string, unknown>
          }))
        }
      }
    });
    followRenameInTemplateTree(designer, "amount", "total");
    expect(
      designer
        .snapshot()
        .children!.widgets!.map(
          (node) => (node.configuration as { source: { componentId: string } }).source.componentId
        )
    ).toEqual(["amount.first", "total"]);
    const { ctrl, held } = harness(scoped(), { pdf: pdf() });
    ctrl.renameId("amount", "total");
    expect(
      (
        held.pdf!.value as { layouts: Array<{ fields?: Array<{ source: { componentId: string } }> }> }
      ).layouts[1]!.fields!.map((field) => field.source.componentId)
    ).toEqual(["amount.first", "total"]);
  });
});

describe("a repeating section's row fields", () => {
  const section = (): ComponentNode => ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "items",
          type: "repeatingSection",
          configuration: { label: "Items" },
          collection: { itemFields: ["sku", "qty", "note"] },
          children: {
            content: [
              { id: "sku", type: "text", configuration: {} },
              { id: "qty", type: "text", configuration: {} },
              { id: "note", type: "text", configuration: {} }
            ]
          }
        }
      ]
    }
  });
  const fieldsOf = (ctrl: BuilderController): unknown => ctrl.snapshot().children!.content![0]!.collection!.itemFields;

  it("lose a field the delete takes, with or without its references, and get it back with one Undo", () => {
    for (const removeReferences of [false, true]) {
      const { ctrl } = harness(section(), {});
      ctrl.remove("qty", { removeReferences });
      expect(fieldsOf(ctrl)).toEqual(["sku", "note"]);
      ctrl.undo();
      expect(fieldsOf(ctrl)).toEqual(["sku", "qty", "note"]);
      ctrl.redo();
      expect(fieldsOf(ctrl)).toEqual(["sku", "note"]);
    }
  });

  it("lose every field a removal of several takes, as one edit", () => {
    const { ctrl } = harness(section(), {});
    expect(ctrl.removeComponents(["sku", "note"])).toEqual(["sku", "note"]);
    expect(fieldsOf(ctrl)).toEqual(["qty"]);
    ctrl.undo();
    expect(fieldsOf(ctrl)).toEqual(["sku", "qty", "note"]);
  });
});

describe("a form test that reads a deleted field", () => {
  const withSection = (): ComponentNode => ({
    ...form(),
    children: {
      content: [
        ...form().children!.content!,
        {
          id: "items",
          type: "repeatingSection",
          configuration: { label: "Items" },
          collection: {},
          children: { content: [{ id: "sku", type: "text", configuration: { dataKey: "code" } }] }
        }
      ]
    }
  });
  const tests = (): FormTestConfiguration => ({
    scenarios: [
      { id: "s1", source: 'test "reads amount"\n  set amount = 2\n  expect other = 1\n' },
      { id: "s2", source: 'test "adds a row"\n  add row to items with code = 1\n' },
      { id: "s3", source: 'test "formula"\n  expect amount + 1 = 3\n' },
      { id: "s4", source: 'test "other only"\n  set other = 1\n' }
    ]
  });
  const make = (journeys?: unknown) => {
    const made = harness(withSection(), { journeys });
    made.ctrl.setTests(tests(), { silent: true });
    return made;
  };

  it("is listed by the delete, worded as never changed, once per scenario", () => {
    const { ctrl } = make();
    expect(ctrl.dependentsOf("amount")).toEqual([
      { kind: "test", testId: "s1", testName: "reads amount" },
      { kind: "test", testId: "s3", testName: "formula" }
    ]);
    expect(ctrl.dependentsOf("sku")).toEqual([{ kind: "test", testId: "s2", testName: "adds a row" }]);
    expect(ctrl.dependentsOf("items").map((entry) => entry.kind === "test" && entry.testId)).toEqual(["s2"]);
    expect(dependentLines(ctrl.dependentsOf("amount"))).toEqual([
      "Test “reads amount” reads it and will fail (tests are never changed)",
      "Test “formula” reads it and will fail (tests are never changed)"
    ]);
  });

  it("offers no box to remove references when only tests read it, and says a ticked box leaves tests alone", () => {
    const { ctrl } = make();
    const onlyTests = deleteConfirmHtml(describeDelete(ctrl, "amount"));
    expect(onlyTests).toContain("Test “reads amount” reads it and will fail (tests are never changed)");
    expect(onlyTests).not.toContain("data-confirm-also-remove");
    expect(onlyTests).toContain("Tests are never changed by a delete: edit or remove them in Tests.");
    const mixed = deleteConfirmHtml(
      describeDelete(
        make({ journeys: [{ id: "j", name: "J", pages: [{ id: "p", title: "P", components: ["amount"] }] }] }).ctrl,
        "amount"
      )
    );
    expect(mixed).toContain("data-confirm-also-remove");
    expect(mixed).toContain(
      "Tests are never changed by a delete, even with references removed: edit or remove them in Tests."
    );
  });

  it("is listed when it calls a host's plugin function, as the assistant's testsAffected lists it", () => {
    const { ctrl } = make();
    ctrl.setTests(
      { scenarios: [...tests().scenarios, { id: "s5", source: 'test "plugin"\n  expect discount(amount) = 3\n' }] },
      { silent: true }
    );
    // Without the host's signatures the scenario does not parse, so nothing of it is read.
    expect(ctrl.dependentsOf("amount").map((entry) => entry.kind === "test" && entry.testId)).toEqual(["s1", "s3"]);
    ctrl.setFormulaSignatures(() => [{ name: "discount", min: 1, max: 1 }]);
    expect(ctrl.dependentsOf("amount").map((entry) => entry.kind === "test" && entry.testId)).toEqual([
      "s1",
      "s3",
      "s5"
    ]);
    expect(deleteConfirmHtml(describeDelete(ctrl, "amount"))).toContain(
      "Test “plugin” reads it and will fail (tests are never changed)"
    );
    expect(ctrl.dependentsOf("other").map((entry) => entry.kind === "test" && entry.testId)).toEqual(["s1", "s4"]);
  });

  it("is left as written by a delete with its references, and by its Undo and Redo", () => {
    const { ctrl } = make();
    ctrl.remove("amount", { removeReferences: true });
    expect(ctrl.tests()).toEqual(tests());
    ctrl.undo();
    expect(ctrl.tests()).toEqual(tests());
    ctrl.redo();
    expect(ctrl.tests()).toEqual(tests());
  });
});
