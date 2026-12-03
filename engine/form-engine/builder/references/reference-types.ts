/**
 * What the reference index is made of. A reference is one place in a form definition, or in a
 * document the builder keeps beside it (the PDF layouts, the journeys, the translations, the
 * tests), that names something of the form: a component by id, a value path, a row key, a
 * placeholder path, a journey page, a journey or a language. Each one says where it sits (its
 * site), what it names (its target) and how a reader of the form should read it (its kind's
 * `reads`), so the builder's rename, removal, dependents and missing-binding checks look at the
 * same list instead of each walking the documents its own way.
 *
 * Types only: no work at import.
 */
import type { JourneyConfiguration } from "../../core/schema/journey.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormTestConfiguration } from "../../core/form-tests/form-test-types.js";
import type { FormTranslations } from "../../core/localization/translations.js";

/** The document a reference lives in. */
export type ReferenceDocument = "form" | "journeys" | "pdf" | "translations" | "tests";

/** One step into a document: a key of an object, or a position in an array. */
export type PathSegment = string | number;

/**
 * What the index reads: the form's tree and the documents the builder holds beside it, each as
 * the definition stores it. Any of the documents may be left out; the index then has nothing
 * from it.
 */
export interface ReferenceSource {
  root: ComponentNode;
  journey?: JourneyConfiguration | undefined;
  pdf?: PdfConfiguration | undefined;
  translations?: FormTranslations | undefined;
  tests?: FormTestConfiguration | undefined;
}

/** The kinds of reference the index knows; see `registry.ts` for what each one covers. */
export type ReferenceKindId =
  // The form's own tree.
  | "rule"
  | "row-field"
  | "print-slot"
  // The journeys.
  | "journey-question"
  | "journey-fills"
  | "journey-value-to"
  | "journey-value-formula"
  | "journey-own-rule"
  | "journey-route-when"
  | "journey-route-to"
  | "journey-review-label"
  | "journey-default"
  // The PDF layouts.
  | "pdf-when"
  | "pdf-binding"
  | "pdf-text"
  | "pdf-expression"
  | "pdf-source-component"
  | "pdf-source-path"
  | "pdf-source-template"
  | "pdf-source-expression"
  | "pdf-layout-lang"
  // The translations.
  | "translation-owner"
  | "translation-review-label"
  | "translation-print-slot"
  | "translation-pdf-text"
  // The tests.
  | "test-path"
  | "test-collection"
  | "test-row-key"
  | "test-formula-read"
  | "test-pluck"
  | "test-page"
  | "test-journey"
  | "test-locale";

/**
 * Where a reference sits. `path` leads from the document's root to the value the reference is
 * (for the form, from the root component: `["children", "content", 2, "rules", "visibleWhen"]`);
 * a rewriter writes there. The rest names the owners a reader reports, as far as the document has
 * them.
 */
export interface ReferenceSite {
  document: ReferenceDocument;
  path: readonly PathSegment[];
  /** The component of the form, the node of a PDF layout or the journey's own node that holds the reference. */
  nodeId?: string;
  /** The node's type, for a node of a PDF layout or a journey's own node. */
  nodeType?: string;
  /** A rule's key (`visibleWhen`), or the configuration key the reference is kept under (`componentId`, `text`). */
  property?: string;
  /** The PDF layout, with its position and its `kind` as stored. */
  layout?: { id: string; index: number; kind: unknown };
  /** The binding list of a template layout (`fields` or `areas`), the binding's position and its name (`pdfField`, else the area's label, else its id). */
  binding?: { list: "fields" | "areas"; index: number; name: string | undefined };
  /** The journey, with its position and whether it is one the journeys' reader accepts (`validateJourneyShape`). */
  journey?: { id: string; index: number; valid: boolean; name?: unknown };
  /** The page of a journey, with its position. */
  page?: { id: string; index: number; title?: unknown };
  /** The language of a translation. */
  locale?: string;
  /**
   * A test scenario entry (its position and id, its scenario's name, and the journey it runs
   * when it says so with `given journey`), the span of the reference in the entry's source, and the kind of
   * step on the reference's line (`expectValue`, `expectFormula`, …) when it is a step's.
   */
  scenario?: { index: number; id: string; journey?: string; name?: string };
  span?: { line: number; start: number; end: number };
  statement?: string;
}

/**
 * What a reference names. A formula, a condition, an expression tree and a template text name
 * the paths they read: those are worked out on demand (`formula-reads.ts`), since most readers
 * only need to know whether one particular name is among them.
 */
export type ReferenceTarget =
  | { type: "component"; id: string }
  | { type: "value-path"; path: string }
  | { type: "formula"; source: unknown }
  | { type: "condition"; source: unknown }
  | { type: "expression"; tree: unknown }
  | { type: "template"; text: unknown }
  | { type: "row-key"; key: string; collection?: string }
  | { type: "page"; id: string; journeyId?: string }
  | { type: "journey"; id: string }
  | { type: "locale"; code: string };

/** One reference: its kind, where it sits and what it names. */
export interface Reference {
  kind: ReferenceKindId;
  site: ReferenceSite;
  target: ReferenceTarget;
}

/**
 * How a reader of the form reads a kind of reference:
 * - `id`: the component whose id it is, exactly;
 * - `bound-id`: a generated layout's binding: a component id (a PDF field's `componentId`), which
 *   names a component by its id or its value path outside any collection, exactly, as the
 *   renderer resolves it; or a collection path (a repeat's), read as a path;
 * - `path`: a value path, by its leading name or the data path it reaches;
 * - `formula`: a stored rule, a formula or its object form, by the paths the parser reads;
 * - `condition`: a journey condition, a formula or an expression tree, by its form-scoped paths
 *   (a journey condition has no entry, ancestor or host in scope);
 * - `own-formula`: a worked-out value's formula, which reads the journey's own fields on its page
 *   and nothing of the form;
 * - `expression`: an expression tree, by its `path` nodes;
 * - `template`: a text (or a localized text) by its `{{path}}` placeholders;
 * - `answer-template`: a text by the `{{path}}` placeholders that read an answer, each by its value
 *   path alone (the printed form's header and footer, whose title, date, page counters, receipt
 *   and host are the slot's own words);
 * - `key`: a key of a map that is a component id (a Check answers row, a translation's owner);
 * - `row-key`, `page`, `journey`, `locale`: those names, in their own namespaces.
 */
export type ReferenceReads =
  | "id"
  | "bound-id"
  | "path"
  | "formula"
  | "condition"
  | "own-formula"
  | "expression"
  | "template"
  | "answer-template"
  | "key"
  | "row-key"
  | "page"
  | "journey"
  | "locale";

/** One kind of reference in the registry: the document it lives in, and how a reader reads it. */
export interface ReferenceKind {
  id: ReferenceKindId;
  document: ReferenceDocument;
  reads: ReferenceReads;
}
