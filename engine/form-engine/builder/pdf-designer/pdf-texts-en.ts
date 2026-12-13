/**
 * The PDF designer's English (a lazy chunk the builder loads when the PDF side is first opened),
 * kept out of the eager table in `logic/builder-texts.ts` so the builder entry carries none of it
 * Every key here is read only by code in that chunk,
 * through this module's `builderText` and its kin (or `areaWords`, the builder words reading this
 * table); the shell (`pdf-builder-mode.ts`) and the layout conditions the overviews also read keep
 * their words in the core table. The palette, property and canvas-face words (`pdfComponent.*`) are
 * `render/pdf/pdf-components.ts`'s own table, spread in here so a host's catalog lists them with the rest.
 * `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each table to its own readers.
 */
import { areaText } from "../logic/builder-texts.js";
import { PDF_COMPONENT_TEXT_EN } from "../../render/pdf/pdf-components.js";
import { PDF_TEMPLATE_TEXT_EN } from "../../render/pdf/pdf-template-components.js";

export const PDF_EN = {
  ...PDF_COMPONENT_TEXT_EN,
  ...PDF_TEMPLATE_TEXT_EN,
  "pdf.source.path.unknown":
    "The form saves nothing at {names}: nothing is printed for it here unless the page supplies it. Pick a path from the list, or Create form fields builds one.",
  "pdf.preview.label": "PDF preview",
  "pdf.preview.title": "PDF",
  "pdf.preview.titleOf": "{layout} · PDF",
  "pdf.preview.download": "Download",
  "pdf.preview.openTab": "Open in a new tab",
  "pdf.preview.maximize": "Maximize",
  "pdf.preview.restore": "Restore size",
  "pdf.preview.close": "Close",
  "pdf.preview.cleared": "Cleared. Preview again to render without them.",
  "pdf.preview.filled.one": "filled with the {count} answer from Try it",
  "pdf.preview.filled.other": "filled with the {count} answers from Try it",
  "pdf.preview.noAnswers": "no answers yet",
  "pdf.preview.fromTryIt.one": "From Try it: {count} typed answer; change them with Try it.",
  "pdf.preview.fromTryIt.other": "From Try it: {count} typed answers; change them with Try it.",
  "pdf.preview.noneYet": "None yet. Fill the form with Try it and preview again.",
  "pdf.preview.clearAnswers": "Clear answers",
  "pdf.preview.sec.pages": "Pages",
  "pdf.preview.sec.answers": "Answers",
  "pdf.preview.sec.layout": "Layout",
  "pdf.preview.sec.warnings": "Warnings",
  "pdf.preview.none": "None.",
  "pdf.pages.count.one": "{count} page",
  "pdf.pages.count.other": "{count} pages",
  "pdf.pages.blank": "No page images — blank sheets",
  "pdf.pages.unavailable": "Page images unavailable ({reason}) — blank sheets",
  "pdf.pages.drawing": "Drawing the pages…",
  "pdf.page.number": "Page {page}",
  "pdf.page.drag": "Page {page}: drag to draw an area",
  "pdf.page.outOfRange.one": "The PDF has {count} page: an area on page {page} is not printed.",
  "pdf.page.outOfRange.other": "The PDF has {count} pages: an area on page {page} is not printed.",
  "pdf.area.field": "{label} (fillable field: {name})",
  "pdf.field.unresolved": '{name} ({kind}): filled from "{source}", which the form no longer has',
  "pdf.field.clash":
    'The PDF already has a field named "{clash}", so the area\'s field "{name}" would not be made: {fix}.',
  "pdf.field.clash.typeName": "type another field name",
  "pdf.field.clash.rename": "rename the area, or type a field name",
  "pdf.attachment.name.path":
    "The attachment's file name cannot hold a / or a \\: type a name alone, such as answers.json.",
  "pdf.add.label": "Add a layout",
  "pdf.add.custom": "Custom layout",
  "pdf.add.fromForm": "From the form",
  "pdf.add.blank": "A blank page",
  "pdf.add.copy": "A copy of this layout",
  "pdf.add.populate": "Populate an existing PDF",
  "pdf.add.load": "Load a PDF…",
  "pdf.add.name.label": "Name this layout",
  "pdf.add.name.hint": "Enter creates it; Escape cancels.",
  "pdf.add.name.confirm": "Create layout",
  "pdf.add.name.cancel": "Cancel",
  "pdf.summary.map.mapped.one": "{count} PDF field mapped",
  "pdf.summary.map.mapped.other": "{count} PDF fields mapped",
  "pdf.summary.map.new": " ({count} just now).",
  "pdf.summary.map.none": " (none new).",
  "pdf.summary.map.unplaced.one": "{count} form field not placed on this PDF: {names}.",
  "pdf.summary.map.unplaced.other": "{count} form fields not placed on this PDF: {names}.",
  "pdf.summary.map.unplaced.none": "Every form field is placed on this PDF.",
  "pdf.summary.map.mismatch.one": "{count} option mismatch: {names}.",
  "pdf.summary.map.mismatch.other": "{count} option mismatches: {names}.",
  "pdf.summary.map.mismatch.none": "No option mismatches.",
  "pdf.summary.noFillable": "This PDF has no fillable fields.",
  "pdf.add.noExecutor": "The PDF executor is not loaded: its fields are read once it is.",
  "pdf.add.error.empty": '"{name}" is empty, so it is not a PDF.',
  "pdf.add.error.large":
    '"{name}" is larger than {megabytes} MB, the most a layout embeds. Host the PDF and choose it from the list instead.',
  "pdf.add.error.notPdf": '"{name}" is not a PDF: it does not start with %PDF-.',
  "pdf.add.error.read": '"{name}" could not be read: {message}',
  "pdf.layout.derivedByAnswers": "derived from the form, chosen by the answers: the form has no layout",
  "pdf.layout.derived": "derived from the form",
  "pdf.layout.openNamed": "{name}, the open layout",
  "pdf.layout.open": "the open layout",
  "pdf.layout.byCondition": "{name}, chosen by the answers: its condition held",
  "pdf.layout.byDefault": "{name}, chosen by the answers: no condition held, so the declared default",
  "pdf.layout.byFirst": "{name}, chosen by the answers: no condition held and none is the default, so the first layout",
  "pdf.report.field": "{field}: {status}",
  "pdf.report.area": "{id} (area, p.{page}): {status}",
  "pdf.report.areaField": " · field “{field}”",
  "pdf.report.message": " — {message}",
  "pdf.report.status.filled": "filled",
  "pdf.report.status.cleared": "cleared",
  "pdf.report.status.empty": "empty",
  "pdf.report.status.overflow": "overflow",
  "pdf.report.status.missing": "missing",
  "pdf.report.status.unsupported": "unsupported",
  "pdf.skip.signature": "A signature field is signed, not filled in: choose it in the layout's signature settings.",
  "pdf.skip.button": "A button holds no answer.",
  "pdf.skip.unknown": "The kind of this field could not be read.",
  "pdf.skip.readOnly": "The PDF marks this field read-only, so nobody fills it in.",
  "pdf.skip.none": "Nothing can be built for it.",
  "pdf.source.componentMissing":
    'Filled from "{id}", which the form no longer has: nothing is printed here. Choose another component, or Create form fields builds one.',
  "pdf.source.template.unknown": "Reads {names}, which no field of the form holds: nothing is printed for it here.",
  "pdf.source.template.renderer": "{name} names no field; the PDF's own name is {suggestion}.",
  "pdf.source.expression.unknown":
    "Filled from {names}, which the form no longer has: nothing is printed for it here. Choose another source, or Create form fields builds one.",
  "pdf.fieldName.period":
    '"{name}" cannot name a PDF field: a period separates the parts of a field\'s path, and no part may be empty.'
} as const;

export const { builderText, builderPlural, builderTemplateParts, formatListText, areaWords } =
  /* @__PURE__ */ areaText(PDF_EN);
