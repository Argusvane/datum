/**
 * The registry of reference kinds: every kind of place in a form definition, or in a document the
 * builder keeps beside it, that names something of the form, with the document it lives in and how a
 * reader reads it. The schema fields each kind covers are listed apart (`registry-fields.ts`),
 * for the coverage test, which holds the schemas to this list: a field that names a component
 * cannot be added without the index knowing it.
 *
 * Static data and lookups only: the collectors live beside it, one module per document, so a
 * chunk that needs one document's references does not take the others'.
 */
import type { ReferenceKind, ReferenceKindId } from "./reference-types.js";

/** Every kind the index knows, by document: the form's own, the journeys', the layouts', the translations', the tests'. */
export const REFERENCE_KINDS: readonly ReferenceKind[] = [
  /** A component's rule, whatever its key: a formula, or the object form's `formula`, reading components by id, a row's fields by key (`row.sku`) and a section's column by key (`pluck(items, "sku")`). */
  { id: "rule", document: "form", reads: "formula" },
  /** A repeating section's row fields, listed by component id. */
  { id: "row-field", document: "form", reads: "id" },
  /** The printed form's header and footer slots: `{{path}}` placeholders reading answers by value path. */
  { id: "print-slot", document: "form", reads: "template" },
  /** A page's question: a component id in its `components`, or a question node's `componentId`. */
  { id: "journey-question", document: "journeys", reads: "id" },
  /** A field the journey owns that fills a form component, by id. */
  { id: "journey-fills", document: "journeys", reads: "id" },
  /** A worked-out value's target component, by id. */
  { id: "journey-value-to", document: "journeys", reads: "id" },
  /** A worked-out value's formula, which reads the page's own fields. */
  { id: "journey-value-formula", document: "journeys", reads: "condition" },
  /** The four conditions of a node the journey owns (`visibleWhen`, `enabledWhen`, `readonlyWhen`, `requiredWhen`): a formula or an expression tree. */
  { id: "journey-own-rule", document: "journeys", reads: "condition" },
  /** A route's condition: a formula or an expression tree reading answers by component id. */
  { id: "journey-route-when", document: "journeys", reads: "condition" },
  /** The page a route leads to, by page id. */
  { id: "journey-route-to", document: "journeys", reads: "page" },
  /** A Check answers step's wording of a row, keyed by the component's id. */
  { id: "journey-review-label", document: "journeys", reads: "key" },
  /** The journey a form opens with, by journey id. */
  { id: "journey-default", document: "journeys", reads: "journey" },
  /** A layout's condition: a formula reading answers by component id. */
  { id: "pdf-when", document: "pdf", reads: "formula" },
  /** A generated layout's node bound to the form: a field by component id, a repeat or a table by collection path. */
  { id: "pdf-binding", document: "pdf", reads: "bound-id" },
  /** A text block's text or a signature's caption, plain or localized: `{{path}}` placeholders reading answers. */
  { id: "pdf-text", document: "pdf", reads: "template" },
  /** A text block's computed words: an expression tree whose `path` nodes read answers. */
  { id: "pdf-expression", document: "pdf", reads: "expression" },
  /** A template mapping's or area's source that is a component, by id. */
  { id: "pdf-source-component", document: "pdf", reads: "id" },
  /** A template mapping's or area's source that is a value path. */
  { id: "pdf-source-path", document: "pdf", reads: "path" },
  /** A template mapping's or area's fill text: `{{path}}` placeholders reading answers. */
  { id: "pdf-source-template", document: "pdf", reads: "template" },
  /** A template mapping's or area's source that is a formula. */
  { id: "pdf-source-expression", document: "pdf", reads: "formula" },
  /** A layout's document language, a code the form declares written as plain text. */
  { id: "pdf-layout-lang", document: "pdf", reads: "locale" },
  /** A component's translations, kept under its id. */
  { id: "translation-owner", document: "translations", reads: "key" },
  /** A Check answers row's translations, kept under the id of the component it words. */
  { id: "translation-review-label", document: "translations", reads: "key" },
  /** A translation of a print header or footer slot, with the placeholders its default has. */
  { id: "translation-print-slot", document: "translations", reads: "template" },
  /** A translation of a PDF text block, signature caption or template fill, with the placeholders its default has. */
  { id: "translation-pdf-text", document: "translations", reads: "template" },
  /** A value path a scenario sets, clears or checks (`set items[0].qty = 2`). */
  { id: "test-path", document: "tests", reads: "path" },
  /** A collection a scenario adds a row to, removes one from or counts. */
  { id: "test-collection", document: "tests", reads: "path" },
  /** A row key `add row to items with qty = 2` names, relative to the new row. */
  { id: "test-row-key", document: "tests", reads: "row-key" },
  /** A read inside `expect <formula>`, which names a component by its whole id, backticked or bare. */
  { id: "test-formula-read", document: "tests", reads: "id" },
  /** The key of `pluck(<section>, "<key>")` inside `expect <formula>`. */
  { id: "test-pluck", document: "tests", reads: "row-key" },
  /** A journey page a scenario expects to be on, by page id. */
  { id: "test-page", document: "tests", reads: "page" },
  /** The journey a scenario runs (`given journey = main`). */
  { id: "test-journey", document: "tests", reads: "journey" },
  /** The language a scenario runs in (`given locale = "fr"`). */
  { id: "test-locale", document: "tests", reads: "locale" }
];

const BY_ID: ReadonlyMap<ReferenceKindId, ReferenceKind> = new Map(REFERENCE_KINDS.map((kind) => [kind.id, kind]));

/** The registry entry of `id`. */
export function referenceKind(id: ReferenceKindId): ReferenceKind {
  return BY_ID.get(id)!;
}
