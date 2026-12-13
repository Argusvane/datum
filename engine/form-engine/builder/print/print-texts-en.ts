/**
 * The Print workspace's English (a lazy chunk the builder loads on first opening Print), kept out
 * of the eager table in `logic/builder-texts.ts` so the builder entry carries none of it. Every
 * key here is read only by code in that chunk, through this module's `builderText` and its kin
 * (or `areaWords`): the lookup is the builder's one, this table only supplies the English.
 * `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each table to its
 * own readers.
 *
 * The keys start `printing.`, never `print.`: the form's own print settings are property paths
 * spelled `print.…`, which the readers check would mistake for this table's keys.
 */
import { areaText } from "../logic/builder-texts.js";

export const PRINT_EN = {
  // The settings card
  "printing.title": "Print",
  "printing.lead": "What the paper carries. How it looks comes from the form's print theme, {theme}.",
  "printing.lead.basic": "the basic look",
  "printing.exact": "For exact pages, the same on every printer, use a PDF layout in PDF.",
  "printing.versions.title": "Versions",
  "printing.version.answers": "Answers",
  "printing.version.answers.note": "A summary of what was answered",
  "printing.version.blank": "Blank form",
  "printing.version.blank.note": "Empty boxes to fill in by hand",
  "printing.version.filled": "Filled form",
  "printing.version.filled.note": "The form's boxes with the answers in them",
  "printing.versions.default": "Printed when none is asked for",
  "printing.versions.last": "At least one version stays offered.",
  "printing.page.title": "Page",
  "printing.page.titleOnFirst": "Form title on the first page",
  "printing.page.scale": "Scale (%)",
  "printing.page.scale.problem": "A scale from 25 to 200.",
  "printing.page.host": "Paper size and margins are set by the page that embeds the form.",
  "printing.slots.title": "Header and footer",
  "printing.slots.lead":
    "One line at the top and bottom of every page, each with a start and an end. Placeholders in double braces are filled in as it prints.",
  "printing.slot.header.start": "Header, start",
  "printing.slot.header.end": "Header, end",
  "printing.slot.footer.start": "Footer, start",
  "printing.slot.footer.end": "Footer, end",
  "printing.slot.default": "Default",
  "printing.slot.reset": "Use the default",
  "printing.slot.resetLabel": "Put {slot} back to its default",
  "printing.slot.missing": "Reads {names}, which no field of the form holds: it prints blank.",
  "printing.slot.missingRenderer": "{name} names no field; the printer's own name is {suggestion}.",
  "printing.insert.label": "Insert into {slot}",
  "printing.insert.button": "Insert",
  "printing.insert.title": "Form title",
  "printing.insert.pages": "Page numbers",
  "printing.insert.date": "Date printed",
  "printing.insert.receipt": "Receipt value…",
  "printing.insert.fields": "Fields",
  "printing.slots.chromium.title": "Chrome and Edge only",
  "printing.slots.chromium":
    "Firefox and Safari print their own header and footer, chosen in the print dialog. For a line that must be on every page in every browser, use a PDF layout.",
  "printing.breaks.title": "Page breaks and what prints",
  "printing.breaks.lead": "Select anything on the pages to set how it prints.",
  "printing.breaks.none": "Nothing in this form sets how it prints yet.",
  "printing.breaks.on.screen": "On screen only",
  "printing.breaks.on.paper": "On paper only",
  "printing.breaks.breakBefore": "Starts a new page",
  "printing.breaks.keepTogether": "Kept together",
  "printing.breaks.show.always": "Always printed",
  "printing.breaks.show.answered": "Printed when answered",
  "printing.breaks.clear": "Clear",
  "printing.breaks.clearLabel": "Clear how {label} prints",
  "printing.breaks.select": "Show {label}",
  "printing.breaks.journey": "Each journey page starts a new sheet",
  "printing.component.back": "Print",
  "printing.component.backLabel": "Back to the print settings",
  "printing.component.lead": "How this prints. Its fields and look are edited in Form.",
  "printing.pick.label": "Component",
  "printing.pick.none": "None: the form's print settings",
  "printing.pick.option": "{label} ({type})",
  // The toolbar
  "printing.toolbar": "Preview tools",
  "printing.version.group": "Version",
  "printing.version.short.answers": "Answers",
  "printing.version.short.blank": "Blank",
  "printing.version.short.filled": "Filled",
  "printing.sample.label": "Sample answers",
  "printing.sample.none": "No answers",
  "printing.sample.try": "The answers typed in Try it",
  "printing.sample.pasted": "A pasted submission…",
  "printing.sample.tests": "Tests",
  "printing.sample.test": "Test · {name}",
  "printing.sample.noTests": "No tests in this form yet",
  "printing.language": "Language",
  "printing.paper": "Paper",
  "printing.paper.letter": "Letter",
  "printing.paper.A4": "A4",
  "printing.zoom.out": "Zoom out",
  "printing.zoom.in": "Zoom in",
  "printing.zoom.fit": "Fit",
  "printing.zoom.value": "{percent}%",
  "printing.pages.one": "About {count} page · {paper}",
  "printing.pages.other": "About {count} pages · {paper}",
  "printing.test": "Print a test page",
  "printing.preview.title": "Preview",
  "printing.preview.lead": "What the sheet is drawn with. For this session only, never saved in the form.",
  // The samples
  "printing.pasted.label": "Submission (JSON)",
  "printing.pasted.hint":
    "The answers alone, a submission as the form sends it, or a saved record. Kept for this session only.",
  "printing.pasted.error.json": "That is not JSON.",
  "printing.pasted.error.shape": "No answers found in that JSON.",
  "printing.receipt.toggle": "Sample receipt",
  "printing.receipt.set": "(set)",
  "printing.receipt.label": "Sample receipt (JSON)",
  "printing.receipt.placeholder": '{ "reference": "CG-2026-00418" }',
  "printing.receipt.hint":
    "What the server's reply would carry, read by the receipt placeholders. Kept for this session only.",
  "printing.receipt.error.json": "That is not JSON.",
  "printing.receipt.error.shape": "A receipt is a JSON object.",
  // The sheet
  "printing.fallback":
    "The {theme} print theme cannot draw this form as it should, so the preview shows the basic look.",
  "printing.frame": "The printed form",
  "printing.sheet.label": "Preview of the printed form",
  "printing.break.estimated": "Page {page} starts about here",
  "printing.break.forced": "New page: {label}",
  "printing.break.forcedUnnamed": "New page",
  "printing.empty.title": "Nothing to print yet",
  "printing.empty.body": "This form has no fields. Add some in Form and they show here as they print.",
  "printing.failed": "The preview could not be drawn.",
  "printing.say.cleared": "{label} prints as the form does by default."
} as const;

export const { builderText, builderPlural, builderTemplateParts, formatListText, areaWords } =
  /* @__PURE__ */ areaText(PRINT_EN);
