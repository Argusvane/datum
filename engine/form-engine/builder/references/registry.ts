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
import { TEST_REFERENCE_KINDS } from "./registry-tests.js";

/**
 * The kinds the builder reads on every edit, by document: the form's own, the journeys', the
 * layouts', the translations'. The tests' are in `registry-tests.ts`, with the Tests chunk. What
 * each kind is (kept out of the list itself, which ships wherever the builder's modules do):
 *
 * - `rule`: a component's rule, whatever its key: a formula, or the object form's `formula`,
 *   reading components by id, a row's fields by key (`row.sku`) and a section's column by key
 *   (`pluck(items, "sku")`).
 * - `row-field`: a repeating section's row fields, listed by component id.
 * - `print-slot`: the printed form's header and footer slots: `{{path}}` placeholders reading
 *   answers by value path.
 * - `journey-question`: a page's question: a component id in its `components`, or a question
 *   node's `componentId`.
 * - `journey-fills`: a field the journey owns that fills a form component, by id.
 * - `journey-value-to`: a worked-out value's target component, by id.
 * - `journey-value-formula`: a worked-out value's formula, which reads the page's own fields
 *   and nothing of the form.
 * - `journey-own-rule`: the four conditions of a node the journey owns (`visibleWhen`,
 *   `enabledWhen`, `readonlyWhen`, `requiredWhen`): a formula or an expression tree.
 * - `journey-route-when`: a route's condition: a formula or an expression tree reading answers
 *   by component id.
 * - `journey-route-to`: the page a route leads to, by page id.
 * - `journey-review-label`: a Check answers step's wording of a row, keyed by the component's
 *   id.
 * - `journey-default`: the journey a form opens with, by journey id.
 * - `pdf-when`: a layout's condition: a formula reading answers by component id.
 * - `pdf-binding`: a generated layout's node bound to the form: a field by component id or
 *   value path, a repeat or a table by collection path.
 * - `pdf-text`: a text block's text or a signature's caption, plain or localized: `{{path}}`
 *   placeholders reading answers.
 * - `pdf-expression`: a text block's computed words: an expression tree whose `path` nodes read
 *   answers.
 * - `pdf-source-component`: a template mapping's or area's source that is a component, by id.
 * - `pdf-source-path`: a template mapping's or area's source that is a value path.
 * - `pdf-source-template`: a template mapping's or area's fill text: `{{path}}` placeholders
 *   reading answers.
 * - `pdf-source-expression`: a template mapping's or area's source that is a formula.
 * - `pdf-layout-lang`: a layout's document language, a code the form declares written as plain
 *   text.
 * - `translation-owner`: a component's translations, kept under its id.
 * - `translation-review-label`: a Check answers row's translations, kept under the id of the
 *   component it words.
 * - `translation-print-slot`: a translation of a print header or footer slot, with the
 *   placeholders its default has.
 * - `translation-pdf-text`: a translation of a PDF text block, signature caption or template
 *   fill, with the placeholders its default has.
 */
export const REFERENCE_KINDS: readonly ReferenceKind[] = [
  { id: "rule", document: "form", reads: "formula" },
  { id: "row-field", document: "form", reads: "id" },
  { id: "print-slot", document: "form", reads: "answer-template" },
  { id: "journey-question", document: "journeys", reads: "id" },
  { id: "journey-fills", document: "journeys", reads: "id" },
  { id: "journey-value-to", document: "journeys", reads: "id" },
  { id: "journey-value-formula", document: "journeys", reads: "own-formula" },
  { id: "journey-own-rule", document: "journeys", reads: "condition" },
  { id: "journey-route-when", document: "journeys", reads: "condition" },
  { id: "journey-route-to", document: "journeys", reads: "page" },
  { id: "journey-review-label", document: "journeys", reads: "key" },
  { id: "journey-default", document: "journeys", reads: "journey" },
  { id: "pdf-when", document: "pdf", reads: "formula" },
  { id: "pdf-binding", document: "pdf", reads: "bound-id" },
  { id: "pdf-text", document: "pdf", reads: "template" },
  { id: "pdf-expression", document: "pdf", reads: "expression" },
  { id: "pdf-source-component", document: "pdf", reads: "id" },
  { id: "pdf-source-path", document: "pdf", reads: "path" },
  { id: "pdf-source-template", document: "pdf", reads: "template" },
  { id: "pdf-source-expression", document: "pdf", reads: "formula" },
  { id: "pdf-layout-lang", document: "pdf", reads: "locale" },
  { id: "translation-owner", document: "translations", reads: "key" },
  { id: "translation-review-label", document: "translations", reads: "key" },
  { id: "translation-print-slot", document: "translations", reads: "answer-template" },
  { id: "translation-pdf-text", document: "translations", reads: "template" }
];

const BY_ID: ReadonlyMap<ReferenceKindId, ReferenceKind> = new Map(
  [...REFERENCE_KINDS, ...TEST_REFERENCE_KINDS].map((kind) => [kind.id, kind])
);

/** The registry entry of `id`, a test scenario's kinds (`registry-tests.ts`) included. */
export function referenceKind(id: ReferenceKindId): ReferenceKind {
  return BY_ID.get(id)!;
}
