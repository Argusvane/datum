/**
 * The PDF mode's English (its bar, its layout list and empty state, a template's summary, source
 * and fill, and the layout texts the Languages workspace lists under PDF), in the lazy chunk the
 * builder loads on first opening PDF, kept out of the eager table in `logic/builder-texts.ts` (to
 * keep the eager bundle small). Read only by the mode's modules (`pdf-builder-mode.ts`,
 * `pdf-layout-texts.ts`, `pdf-layout-entry.ts`, `pdf-template-fill.ts`, `pdf-template-source.ts`,
 * `pdf-mode-preview.ts`), through this module's lookups; a host catalog words them by key as any
 * other. The designer's own words are `pdf-texts-en.ts`, in the designer's chunk. A word the mode
 * shares with the designer or with the assistant's documents tools (`pdf.newName.*`,
 * `pdf.fill.more`) stays in the eager table: those chunks share no chunk a table could ride in. So
 * does `pdf.add.error.heavy`, which the shared size check (`definition-budget.ts`) words.
 * `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each table to
 * its own readers.
 */
import { areaText } from "../logic/builder-texts.js";

export const PDF_MODE_EN = {
  "languages.pdf.group": "PDF layout · {name}",
  "languages.pdf.name": "Layout name",
  "languages.pdf.title": "Document title",
  "languages.pdf.attachment": "Attachment description",
  "languages.pdf.reason": "Signature reason",
  "languages.pdf.heading": "Heading",
  "languages.pdf.text": "Text",
  "languages.pdf.fieldLabel": "Label override",
  "languages.pdf.emptyText": "Text when empty",
  "languages.pdf.alt": "Alternative text",
  "languages.pdf.caption": "Signature caption",
  "languages.pdf.fill": "Text filled into {name}",
  "pdf.bar.suggest": "Suggest mappings",
  "pdf.bar.suggest.title": "Fill every unmapped field whose name matches a form component's id or label",
  "pdf.bar.createFields": "Create form fields",
  "pdf.bar.createFields.title": "Add a form field for every PDF field nothing fills, and fill the PDF field from it",
  "pdf.bar.preview": "Preview PDF",
  "pdf.bar.rendering": "Rendering…",
  "pdf.bar.preview.noExecutor": "No PDF executor is available",
  "pdf.bar.preview.layout": "Render this layout with the answers in Try it now (none once Try it has ended)",
  "pdf.bar.preview.derived":
    "Render the PDF printed without a layout, with the answers in Try it now (none once Try it has ended)",
  "pdf.badge.conditional": "Conditional",
  "pdf.settings.label": "Layout",
  "pdf.order.label": "Which layout prints",
  "pdf.order.open": "Open the PDF layouts",
  "pdf.tryIt.derived": "PDF · derived from the form",
  "pdf.paper.custom": "Custom",
  "pdf.paper.landscape": "{size} landscape",
  "pdf.provenance.uploaded": "uploaded; travels with the form",
  "pdf.provenance.host": "provided by the host",
  "pdf.unusable.one":
    "{count} PDF layout in the definition is unusable and was left out; saving the form now removes it. {list}",
  "pdf.unusable.other":
    "{count} PDF layouts in the definition are unusable and were left out; saving the form now removes them. {list}",
  "pdf.status.inspecting": "Inspecting the template…",
  "pdf.status.waiting": "{name} ({provenance}) — waiting for the PDF executor to read its fields.",
  "pdf.status.failed": "{name} ({provenance}) — {problem}",
  "pdf.summary.lead": "{name} ({provenance}) · ",
  "pdf.summary.pages.one": "{count} page",
  "pdf.summary.pages.other": "{count} pages",
  "pdf.summary.noFields": "no form fields on {pages} — draw areas on the pages to place answers",
  "pdf.summary.fields.one": "{count} field on {pages} · areas can be drawn on the pages",
  "pdf.summary.fields.other": "{count} fields on {pages} · areas can be drawn on the pages",
  "pdf.summary.unplaced.one": " · {count} field has no page position and is not drawn on the pages",
  "pdf.summary.unplaced.other": " · {count} fields have no page position and are not drawn on the pages",
  "pdf.summary.xfa": " · XFA present (removed on fill)",
  "pdf.summary.encrypted": " · encrypted",
  "pdf.summary.scripts": " · This PDF carries scripts; they are kept and run only in the viewer",
  "pdf.summary.pdfa": " · PDF/A-{level}",
  "pdf.summary.notPdfa": " · not PDF/A",
  "pdf.fill.noForm": "There is no populated form with fields to build from.",
  "pdf.fill.formUnsaved": "The Form tab has unsaved edits to {id}: save or discard them there, then create the fields.",
  "pdf.fill.layoutUnsaved": "This layout has unsaved edits: save or discard them, then create the fields.",
  "pdf.fill.layoutUnsavedNamed": "This layout has unsaved edits to {id}: save or discard them, then create the fields.",
  "pdf.fill.holding": "the Form tab is holding unsaved edits",
  "pdf.fill.refused": "No form fields were created: {reason}.",
  "pdf.fill.refusedDefault": "the form refused them",
  "pdf.fill.nothingLeft": "Nothing to create. Left out: {list}.",
  "pdf.fill.nothingAll": "Nothing to create: every field of this PDF is filled already.",
  "pdf.fill.formFields.one": "{count} form field",
  "pdf.fill.formFields.other": "{count} form fields",
  "pdf.fill.pdfFields.one": "{count} PDF field",
  "pdf.fill.pdfFields.other": "{count} PDF fields",
  "pdf.fill.had": ", {count} of them from fields the form had",
  "pdf.fill.left": " Left out: {list}.",
  "pdf.fill.done":
    "Added {added} and filled {filled}{had}.{left} Undo here takes the filling back; undo on the Form tab takes the fields back.",
  "pdf.empty.title": "No PDF layouts",
  "pdf.empty.body":
    "A layout sets how the form prints: a document built from the form and arranged here, or an existing PDF filled from the answers. Several layouts can be chosen between by the answers.",
  "pdf.empty.hint":
    "Until there is one, a PDF of this form is printed from the form as it stands; nothing is written into the definition for it. Preview PDF shows that one.",
  "pdf.empty.add": "New layout…"
} as const;

export const { builderText, builderPlural, formatListText } = /* @__PURE__ */ areaText(PDF_MODE_EN);
