/**
 * What else in a form leans on a component, for the delete confirmation and its "Also remove
 * references" choice: the rules of other components that read
 * it, the journey pages that list or condition on it, and the PDF layouts that bind to it; and the
 * test scenarios that read it, which are listed and never changed.
 *
 * Two pure functions over a {@link DependentsSource} (the tree, plus the journeys' and the
 * layouts' blocks as the modes hold them): {@link dependentsOf} says what depends on a
 * component and everything inside it, {@link withoutDependents} says what each owner of a
 * reference would hold with those references cleared. The controller turns the second into
 * one history entry together with the removal itself (`BuilderController.remove`), so the
 * component and its references come back with one Undo.
 *
 * Both read the reference index (`../references/`): the references the tree, the journeys and the
 * layouts hold, and which of them read what the removal takes (`referenceReadsRemoval`). The kinds
 * looked at here are those a delete lists.
 *
 * Pure, static and free of work at import.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import type { JourneyConfiguration } from "../../core/schema/journey.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { FormTestConfiguration } from "../../core/form-tests/form-test-types.js";
import type { FormulaFunctionSignature } from "../../core/expressions/formula-types.js";
import { collectTestReferences } from "../references/collect-tests.js";
import { builderPlural, builderText, type BuilderTextOptions } from "../logic/builder-texts.js";
import { isRecord } from "../../core/util/values.js";
import { collectFormReferences, formNodeAt } from "../references/collect-form.js";
import { collectJourneyReferences } from "../references/collect-journeys.js";
import { collectPdfReferences } from "../references/collect-pdf.js";
import { applyDocumentEdits, type DocumentEdit } from "../references/document-edits.js";
import {
  answerPathReads,
  referenceReadsRemoval,
  removalOf,
  textWithout,
  textsOf,
  type Removal
} from "../references/removal.js";
import { clearPrintSlotReferences } from "../references/rewrite-print.js";
import type { Reference, ReferenceKindId } from "../references/reference-types.js";

export { removalOf, rowKeysOf, rulesWithout, type Removal } from "../references/removal.js";

/** What the dependents are read from: the form's tree, and the blocks the modes hold. */
export interface DependentsSource {
  root: ComponentNode;
  /** The journeys' block, when the form has the Journeys mode's. */
  journey?: JourneyConfiguration | undefined;
  /** The PDF layouts' block, when the form has the PDF mode's. */
  pdf?: PdfConfiguration | undefined;
  /** The form's test scenarios: listed when one reads what a delete takes, never changed. */
  tests?: FormTestConfiguration | undefined;
  /** The host's plugin functions' signatures, so a scenario that calls one parses and is read. */
  signatures?: readonly FormulaFunctionSignature[] | undefined;
}

/** A rule of another component that reads the component. */
export interface RuleDependent {
  kind: "rule";
  /** The component that holds the rule. */
  componentId: string;
  /** What the author sees it called: its label, else its id. */
  name: string;
  /** The rule's key (`visibleWhen`, `requiredWhen`, a calculation's). */
  rule: string;
}

/** A journey page that lists, fills from, or conditions on the component. */
export interface JourneyDependent {
  kind: "journey";
  journeyId: string;
  journeyName: string;
  pageId: string;
  pageName: string;
  /**
   * `question`: the page lists it. `fills`: a field the page owns is filled from it. `value`: a
   * worked-out value writes to it (its formula reads the page's own fields, never the form). `rule`: a field the page owns has a rule that
   * reads it. `route`: a route's condition. `label`: a Check answers step words its row.
   */
  where: "question" | "fills" | "value" | "rule" | "route" | "label";
}

/** A PDF layout bound to the component. */
export interface PdfDependent {
  kind: "pdf";
  layoutId: string;
  layoutName: string;
  /** `when`: the layout's condition. `node`: a field, repeat or table of a generated layout. `field`: a template's field mapping (a `template` fill's `{{id}}` included). `area`: a template's drawn area (likewise). `text`: a text block or signature caption writes `{{id}}`. `expression`: a text block computes its words from an expression that reads it. */
  where: "when" | "node" | "field" | "area" | "text" | "expression";
  /** The node id, AcroForm field name or area label, for those that have one. */
  detail?: string;
}

/** The printed form's header or footer, which writes the component's answer as a placeholder. */
export interface PrintDependent {
  kind: "print";
  band: "header" | "footer";
}

/**
 * A test scenario that reads the component: it will fail once the component is gone. Listed,
 * never changed: no delete, with its references or without, edits a test.
 */
export interface TestDependent {
  kind: "test";
  /** The scenario entry's id. */
  testId: string;
  /** Its name (`test "<name>"`), else its id. */
  testName: string;
}

export type Dependent = RuleDependent | JourneyDependent | PdfDependent | PrintDependent | TestDependent;

/** The kinds of a scenario's reference that name a component or its data, as the test runner reads them; a `pluck` key and a page, journey or language name none. */
const TEST_KINDS: ReadonlySet<ReferenceKindId> = new Set([
  "test-path",
  "test-collection",
  "test-row-key",
  "test-formula-read"
]);

/** What each owner holds once the references to a component are cleared. `undefined` blocks: unchanged. */
export interface WithoutDependents {
  /** The components whose rules change, with the rules they keep (`undefined`: none left). */
  rules: Array<{ componentId: string; rules: ComponentRules | undefined }>;
  /** The journeys' block rewritten; absent when no journey changes. */
  journey?: JourneyConfiguration;
  /** The layouts' block rewritten; absent when no layout changes. */
  pdf?: PdfConfiguration;
  /** The form's print settings with the header and footer rewritten; absent when no slot changes. */
  print?: Record<string, unknown>;
}

/** How a delete lists each kind of reference on a journey page. */
const JOURNEY_WHERE: Partial<Record<ReferenceKindId, JourneyDependent["where"]>> = {
  "journey-question": "question",
  "journey-fills": "fills",
  "journey-value-to": "value",
  "journey-own-rule": "rule",
  "journey-route-when": "route",
  "journey-review-label": "label"
};

/** How a delete lists each kind of reference in a PDF layout; a template's sources by the list they are in. */
const PDF_WHERE: Partial<Record<ReferenceKindId, PdfDependent["where"]>> = {
  "pdf-when": "when",
  "pdf-binding": "node",
  "pdf-text": "text",
  "pdf-expression": "expression"
};

/** The kinds of a template layout's sources: listed by the list they are in, for a layout whose kind is `template`. */
const PDF_SOURCE_KINDS: ReadonlySet<ReferenceKindId> = new Set([
  "pdf-source-component",
  "pdf-source-path",
  "pdf-source-template",
  "pdf-source-expression"
]);

/** The order a layout's dependents are listed in: its condition, its tree's bound nodes, their texts, their computed texts, a template's fields, its areas. */
const PDF_ORDER: readonly PdfDependent["where"][] = ["when", "node", "text", "expression", "field", "area"];

/** What the author reads a node as: its plain-text label, else its id. */
function nameOfNode(node: ComponentNode): string {
  const label = isRecord(node.configuration) ? node.configuration.label : undefined;
  return nameOfText(label) ?? node.id;
}

/** A name or title as the confirmation lists it: the string in the form's default language, `undefined` for anything else or blank. */
function nameOfText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * The references of `source` a delete of `removal` looks at, with whether each reads what it
 * takes: the rules of components outside the removal, the journeys' and the layouts'. A template
 * layout's sources are looked at for a layout whose kind is `template`.
 */
function readersOf(source: DependentsSource, removal: Removal): Reference[] {
  const references = collectPdfReferences(
    source.pdf,
    collectJourneyReferences(source.journey, collectFormReferences(source.root))
  );
  return references.filter((reference) => {
    if (reference.kind === "rule") {
      return !removal.ids.has(reference.site.nodeId!) && referenceReadsRemoval(reference, removal);
    }
    if (reference.kind === "print-slot") {
      return referenceReadsRemoval(reference, removal);
    }
    if (reference.site.document === "journeys") {
      return JOURNEY_WHERE[reference.kind] !== undefined && referenceReadsRemoval(reference, removal);
    }
    if (reference.site.document === "pdf") {
      const listed =
        PDF_WHERE[reference.kind] !== undefined ||
        (PDF_SOURCE_KINDS.has(reference.kind) && reference.site.layout?.kind === "template");
      return listed && referenceReadsRemoval(reference, removal);
    }
    return false;
  });
}

// --- reading --------------------------------------------------------------------------

/**
 * Everything outside `componentId` and what is inside it that names it: other components'
 * rules, the print header and footer, journey pages, PDF layouts. A rule inside the subtree about
 * the subtree goes with it and is no dependent. In the order the form has them: the tree's (its
 * rules, then the header and footer, once each), then the journeys', then the layouts', then the
 * test scenarios that read it (each once; a delete never changes them); each place once per kind
 * of reference.
 */
export function dependentsOf(source: DependentsSource, componentId: string): Dependent[] {
  const removal = removalOf(source.root, componentId);
  const out: Dependent[] = [];
  // A page lists each kind of reference once; a layout lists its condition, then its tree, then its mappings.
  const pages = new Map<string, { base: Omit<JourneyDependent, "where">; wheres: Set<JourneyDependent["where"]> }>();
  const layouts = new Map<
    number,
    { layoutId: string; layoutName: string; found: Array<{ where: PdfDependent["where"]; detail: string | undefined }> }
  >();
  const bands = new Set<PrintDependent["band"]>();
  for (const reference of readersOf(source, removal)) {
    const { site } = reference;
    if (reference.kind === "print-slot") {
      bands.add(site.path[2] as PrintDependent["band"]);
    } else if (reference.kind === "rule") {
      out.push({
        kind: "rule",
        componentId: site.nodeId!,
        name: nameOfNode(formNodeAt(source.root, site.path)),
        rule: site.property!
      });
    } else if (site.document === "journeys") {
      const key = JSON.stringify([site.journey!.index, site.page!.index]);
      let page = pages.get(key);
      if (!page) {
        const journeyId = site.journey!.id;
        const pageId = site.page!.id;
        page = {
          base: {
            kind: "journey",
            journeyId,
            journeyName: nameOfText(site.journey!.name) ?? journeyId,
            pageId,
            pageName: nameOfText(site.page!.title) ?? pageId
          },
          wheres: new Set()
        };
        pages.set(key, page);
      }
      page.wheres.add(JOURNEY_WHERE[reference.kind]!);
    } else {
      const layoutSite = site.layout!;
      let layout = layouts.get(layoutSite.index);
      if (!layout) {
        const declared = (source.pdf as { layouts: unknown[] }).layouts[layoutSite.index] as Record<string, unknown>;
        layout = { layoutId: layoutSite.id, layoutName: nameOfText(declared.name) ?? layoutSite.id, found: [] };
        layouts.set(layoutSite.index, layout);
      }
      const where = PDF_WHERE[reference.kind] ?? (site.binding!.list === "fields" ? "field" : "area");
      layout.found.push({
        where,
        detail:
          where === "when"
            ? undefined
            : where === "node" || where === "text" || where === "expression"
              ? site.nodeId
              : site.binding!.name
      });
    }
  }
  // The header and footer, once each, before the journeys: they are the form's own.
  for (const band of bands) {
    out.push({ kind: "print", band });
  }
  // The journeys' pages, in the order the journeys have them: each kind once per page, as first found.
  for (const { base, wheres } of pages.values()) {
    for (const where of wheres) {
      out.push({ ...base, where });
    }
  }
  for (const layout of [...layouts.entries()].sort(([a], [b]) => a - b).map(([, entry]) => entry)) {
    for (const where of PDF_ORDER) {
      for (const found of layout.found.filter((entry) => entry.where === where)) {
        out.push({
          kind: "pdf",
          layoutId: layout.layoutId,
          layoutName: layout.layoutName,
          where,
          ...(found.detail !== undefined ? { detail: found.detail } : {})
        });
      }
    }
  }
  // Last, the test scenarios that read it, each once: the test runner fails a read of a field the form lacks.
  const tests = new Set<number>();
  for (const reference of collectTestReferences(source.tests, source.signatures)) {
    const scenario = reference.site.scenario!;
    if (!tests.has(scenario.index) && TEST_KINDS.has(reference.kind) && referenceReadsRemoval(reference, removal)) {
      tests.add(scenario.index);
      out.push({ kind: "test", testId: scenario.id, testName: nameOfText(scenario.name) ?? scenario.id });
    }
  }
  return out;
}

// --- clearing -------------------------------------------------------------------------

/**
 * What the owners of the references hold once those are cleared (the "Also remove references"
 * choice). A rule that reads the component is removed; a journey page drops the question and
 * any field it owns that is filled from the component, and its Check answers wording of the
 * component's row (the translations of that wording go too: `withoutReviewLabelTranslations`), loses a condition that reads it, and
 * loses a route whose condition does (a route with no condition is always taken, which is the
 * opposite of what it said); a generated layout drops the nodes bound to it; a template layout
 * unmaps the fields and removes the areas drawn from it, and loses a `when` that reads it. A
 * `{{path}}` placeholder that reads it — in a text block, a signature caption or a template
 * fill — is taken out of the text, which keeps the rest of its words: the placeholder would
 * print blank, and the text around it is the author's (a template fill left with no words is
 * unmapped). A text block's expression that reads it goes, and the block prints its own text. A
 * print header or footer slot loses the placeholders that read its answer, and goes when none is
 * left (`clearPrintSlotReferences`). Nothing else is touched: blocks and owners that read nothing come back as the same objects.
 */
export function withoutDependents(source: DependentsSource, componentId: string): WithoutDependents {
  const removal = removalOf(source.root, componentId);
  const readers = readersOf(source, removal);
  // The tree's rules: each component's that read it, gone, as one change per component in tree order.
  const rules: WithoutDependents["rules"] = [];
  const dropped = new Map<string, { node: ComponentNode; keys: Set<string> }>();
  for (const reference of readers) {
    if (reference.kind === "rule") {
      const at = JSON.stringify(reference.site.path.slice(0, -2));
      if (!dropped.has(at)) {
        dropped.set(at, { node: formNodeAt(source.root, reference.site.path), keys: new Set() });
      }
      dropped.get(at)!.keys.add(reference.site.property!);
    }
  }
  for (const { node, keys } of dropped.values()) {
    const kept = Object.entries(node.rules as ComponentRules).filter(([key]) => !keys.has(key));
    rules.push({
      componentId: node.id,
      rules: kept.length === 0 ? undefined : (Object.fromEntries(kept) as ComponentRules)
    });
  }
  const journey = applyDocumentEdits(
    source.journey,
    readers.filter((reference) => reference.site.document === "journeys").map(journeyClearing)
  );
  const pdf = applyDocumentEdits(
    source.pdf,
    readers
      .filter((reference) => reference.site.document === "pdf")
      .flatMap((reference) => pdfClearing(reference, removal))
  );
  // The header and footer lose the placeholders that read it (`clearPrintSlotReferences`).
  const print = readers.some((reference) => reference.kind === "print-slot")
    ? clearPrintSlotReferences(source.root, undefined, (path) => answerPathReads(path, removal)).print
    : undefined;
  return {
    rules,
    ...(journey !== source.journey && journey !== undefined ? { journey } : {}),
    ...(pdf !== source.pdf && pdf !== undefined ? { pdf } : {}),
    ...(print !== undefined ? { print } : {})
  };
}

/**
 * How a page drops a reference that reads the removal: a question (an id, or a question node), a
 * field filled from it and a worked-out value that writes to it go whole; a condition of
 * a node the journey owns goes from its rules (the rules themselves when none is left); a route
 * whose condition reads it goes; a Check answers step's wording of its row goes.
 */
function journeyClearing(reference: Reference): DocumentEdit {
  const path = reference.site.path;
  switch (reference.kind) {
    case "journey-question":
      // An id in the page's list is the entry; a question node's `componentId` is the node's.
      return { path: typeof path[path.length - 1] === "number" ? path : path.slice(0, -2), op: "drop" };
    case "journey-fills":
    case "journey-value-to":
      return { path: path.slice(0, -2), op: "drop" };
    case "journey-own-rule":
      return { path: path.slice(0, -2), op: "drop-rule", key: reference.site.property! };
    case "journey-review-label":
      // The row's wording goes from the step's labels; the row itself goes with the component.
      return { path, op: "delete" };
    default:
      // A route's condition: the route goes.
      return { path: path.slice(0, -1), op: "drop" };
  }
}

/**
 * How a layout drops a reference that reads the removal: its condition goes; a bound node of a
 * generated tree goes (the tree's root stays); a text loses the placeholders that read it; a text
 * block's expression that reads it goes, and the block prints its own text again; a
 * template mapping or area is unmapped, unless it is filled from a text that keeps words of its
 * own once those placeholders are out.
 */
function pdfClearing(reference: Reference, removal: Removal): DocumentEdit[] {
  const path = reference.site.path;
  switch (reference.kind) {
    case "pdf-when":
      return [{ path, op: "delete" }];
    case "pdf-binding":
      // A node inside a slot goes; the root of the tree is not in one.
      return typeof path[path.length - 3] === "number" ? [{ path: path.slice(0, -2), op: "drop" }] : [];
    case "pdf-expression":
      // The block prints its own text again, as it does with no expression.
      return [{ path, op: "delete" }];
    case "pdf-text":
      return [
        {
          path,
          op: "set",
          value: textWithout(reference.target.type === "template" ? reference.target.text : undefined, removal.ids)
        }
      ];
    case "pdf-source-template": {
      const text = textWithout(reference.target.type === "template" ? reference.target.text : undefined, removal.ids);
      // A fill left with no words fills nothing (the designer reads blank text as no source): unmapped too.
      return textsOf(text).some((entry) => entry.trim() !== "")
        ? [{ path, op: "set", value: text }]
        : [{ path: path.slice(0, -2), op: "drop" }];
    }
    default:
      // A component, path or formula source: the mapping or area goes.
      return [{ path: path.slice(0, -2), op: "drop" }];
  }
}

// --- words ----------------------------------------------------------------------------

/**
 * One line per dependent, for the delete confirmation's list, in the builder's words
 * (`confirm.delete.dependents.*`). Rule and PDF lines say where; a journey line says which page;
 * a print line says which band.
 */
export function dependentLines(dependents: readonly Dependent[], words?: BuilderTextOptions): string[] {
  return dependents.map((dependent) => {
    switch (dependent.kind) {
      case "rule":
        return builderText("confirm.delete.dependents.rule", { rule: dependent.rule, name: dependent.name }, words);
      case "journey":
        return builderText(
          `confirm.delete.dependents.journey.${dependent.where}`,
          { journey: dependent.journeyName, page: dependent.pageName },
          words
        );
      case "pdf":
        return builderText(
          `confirm.delete.dependents.pdf.${dependent.where}`,
          { layout: dependent.layoutName, detail: dependent.detail ?? "" },
          words
        );
      case "print":
        return builderText(`confirm.delete.dependents.print.${dependent.band}`, undefined, words);
      case "test":
        return builderText("confirm.delete.dependents.test", { name: dependent.testName }, words);
    }
  });
}

/** The heading over that list: "2 other places use it". */
export function dependentsHeading(count: number, words?: BuilderTextOptions): string {
  return builderPlural("confirm.delete.dependents", count, undefined, words);
}
