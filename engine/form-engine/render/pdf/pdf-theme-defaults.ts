/**
 * PDF themes: a `PdfThemeDefinition` (`target: "pdf"`) with a
 * `pdf` block — page defaults, typography, colours, the geometry of the paper form (the control
 * box, the choice marks, the field rhythm, headings, tables, boxes, panels, lists, spacing),
 * per-component-type choices and the words a document needs. It registers in the PDF theme
 * registry (pdf-theme-registry.ts), keyed by id. A design-system binding suggests one
 * (`LiveBinding.pdfTheme`); nothing is ever derived from a form look.
 *
 * A PDF theme has no CSS: paper is not styled with stylesheets (rule 20). What it says about a
 * type is a rendition and a style; the rendition ladder in `pdf-renditions.ts` says where
 * that ranks.
 *
 * Two layers of defaults, kept apart on purpose:
 * - the kernel's own constants ({@link PDF_KERNEL_FALLBACKS}): the plain geometry a fill
 *   plan's content areas lay out with, the pair for a block kind a theme's spacing table
 *   leaves out, and the settings {@link PLAIN_PDF_THEME} states;
 * - what {@link resolvePdfTheme} fills in when a theme says nothing (the `DEFAULT_PDF_*`
 *   values): the engine's form look — a label above a boxed answer, numbered sections on
 *   bands, a title block, uppercase captions — which every registered theme takes unless it
 *   says otherwise.
 * {@link PLAIN_PDF_THEME} is the plain record: answers under their labels, no frames, bands,
 * numbering or captions in capitals.
 *
 * Split out of pdf-theme.ts: the defaults and the two shipped themes are what the theme
 * registry registers when the bundle loads, so they stay eager; the merge, scale and selection
 * logic that resolves a theme for a document lives in pdf-theme.ts and the modules it re-exports,
 * and loads with the PDF service.
 */
import { PDF_BLOCK_KINDS, type PdfBlock, type PdfWarning } from "./pdf-document.js";
import type {
  PdfBoxSettings,
  PdfChoiceSettings,
  PdfControlSettings,
  PdfFieldSettings,
  PdfHeadingSettings,
  PdfListSettings,
  PdfPanelSettings,
  PdfTableSettings,
  PdfThemeColors,
  PdfThemeComponentChoice,
  PdfThemeDefinition,
  PdfThemeTexts,
  PdfTypography
} from "./pdf-theme-types.js";

// The theme's types have their own module; their importers still find them here.
export type {
  OptionalTypeRole,
  PdfBoxSettings,
  PdfChoiceSettings,
  PdfComponentStyle,
  PdfControlSettings,
  PdfFieldSettings,
  PdfFontSpec,
  PdfHeadingSettings,
  PdfHeadingTypography,
  PdfListSettings,
  PdfPanelSettings,
  PdfSpacingTable,
  PdfTableSettings,
  PdfTextTransform,
  PdfThemeColors,
  PdfThemeComponentChoice,
  PdfThemeDefinition,
  PdfThemeSettings,
  PdfThemeTexts,
  PdfTypography,
  PdfTypographySettings,
  ResolvedPdfTheme,
  ResolvedPdfThemeColors
} from "./pdf-theme-types.js";

export const DEFAULT_PDF_THEME_ID = "datum-pdf";
export const PLAIN_PDF_THEME_ID = "datum-plain";

// --- The kernel's own constants: the plain settings -------------------------------------------

/**
 * The kernel's own settings: what a fill plan's content areas lay out with (a plan carries the
 * theme's type and colours, not its geometry), the pair for a block kind a document's spacing
 * table leaves out, and the colour an unreadable one falls back to. The kernel reads these
 * (so the two cannot drift), and {@link PLAIN_PDF_THEME} states them as a theme. Not the
 * engine's defaults: those are the form look below.
 */
export const PDF_KERNEL_FALLBACKS = {
  typography: {
    body: { family: "sans-serif", size: 10, lineHeight: 1.35 },
    label: { family: "sans-serif", size: 8, lineHeight: 1.3, bold: true, color: "#555555" },
    heading: { family: "sans-serif", sizes: [18, 14, 12, 11, 10, 10], bold: true },
    mono: { family: "monospace", size: 9, lineHeight: 1.35 }
  } satisfies PdfTypography as PdfTypography,
  colors: {
    text: "#111111",
    muted: "#555555",
    border: "#999999",
    accent: "#1a4480",
    surface: "#f2f2f2"
  } satisfies PdfThemeColors as PdfThemeColors,
  controls: {
    borderWidth: 0.5,
    radius: 0,
    padding: 0,
    minHeight: 20,
    valueFrame: "none",
    selectMark: "none"
  } satisfies PdfControlSettings as PdfControlSettings,
  choice: {
    size: 9,
    widgetSize: 12,
    borderWidth: 0.75,
    radius: 0,
    markStroke: 1.2,
    labelGap: 5,
    optionGap: 2,
    legendGap: 2,
    columns: 1
  } satisfies PdfChoiceSettings as PdfChoiceSettings,
  fields: {
    labelToValue: 1.5,
    labelToControl: 2,
    labelToHint: 1.5,
    hintToControl: 3,
    hints: "hidden",
    hintPosition: "afterLabel"
  } satisfies PdfFieldSettings as PdfFieldSettings,
  headings: {
    numbered: false,
    band: "none",
    bandPadding: 3,
    titleRule: false,
    titleRuleWidth: 1
  } satisfies PdfHeadingSettings as PdfHeadingSettings,
  table: {
    cellPadding: 4,
    borderWidth: 0.5,
    rowMinHeight: 12,
    headerWeight: 700
  } satisfies PdfTableSettings as PdfTableSettings,
  box: { borderWidth: 0.75, padding: 6, radius: 0 } satisfies PdfBoxSettings as PdfBoxSettings,
  panel: { borderWidth: 0.75, radius: 0, padding: 6, headerPadding: 6 } satisfies PdfPanelSettings as PdfPanelSettings,
  list: { indent: 12, gap: 2, bullet: "•" } satisfies PdfListSettings as PdfListSettings,
  /** Every kind, the `list` kind spaced like a paragraph. */
  spacing: {
    heading: [10, 4],
    paragraph: [0, 4],
    labelValue: [0, 6],
    widget: [0, 6],
    checkmark: [0, 3],
    checklist: [0, 6],
    list: [0, 4],
    table: [2, 8],
    image: [2, 6],
    rule: [4, 4],
    spacer: [0, 0],
    box: [2, 6],
    group: [0, 0],
    pageBreak: [0, 0]
  } satisfies Record<PdfBlock["kind"], [number, number]> as Record<PdfBlock["kind"], [number, number]>
};

// --- The engine's defaults: the form look --------------------------------------------------------

const SANS = "sans-serif";

/** The form look's type: a 10pt body, uppercase 8pt captions, bold headings. */
export const DEFAULT_PDF_TYPOGRAPHY: PdfTypography = {
  body: { family: SANS, size: 10, lineHeight: 1.3 },
  label: { family: SANS, size: 8, lineHeight: 1.3, weight: 700, transform: "uppercase" },
  heading: { family: SANS, sizes: [16, 11, 10, 10, 10, 10], lineHeights: [1.25, 1.3, 1.3, 1.3, 1.3, 1.3], weight: 700 },
  mono: { family: "monospace", size: 9, lineHeight: 1.3 },
  hint: { family: SANS, size: 8, lineHeight: 1.3, weight: 400 },
  option: { family: SANS, size: 10, lineHeight: 1.3, weight: 400 },
  legend: { family: SANS, size: 8, lineHeight: 1.3, weight: 700, transform: "uppercase" },
  required: { family: SANS, size: 8, lineHeight: 1.3, weight: 400 },
  small: { family: SANS, size: 8, lineHeight: 1.3, weight: 400 },
  affix: { family: SANS, size: 10, lineHeight: 1.3, weight: 400 },
  stepTag: { family: SANS, size: 8, lineHeight: 1.3, weight: 700 }
};

export const DEFAULT_PDF_COLORS: PdfThemeColors = PDF_KERNEL_FALLBACKS.colors;

export const DEFAULT_PDF_CONTROLS: PdfControlSettings = {
  borderWidth: 0.75,
  radius: 2,
  padding: 4,
  minHeight: 22,
  textareaRows: 3,
  fontSize: 10,
  valueFrame: "box",
  selectMark: "chevron"
};

export const DEFAULT_PDF_CHOICE: PdfChoiceSettings = {
  size: 11,
  widgetSize: 11,
  borderWidth: 0.75,
  radius: 2,
  markStroke: 1.5,
  dotSize: 5,
  labelGap: 5,
  optionGap: 4,
  legendGap: 3,
  columns: 1
};

export const DEFAULT_PDF_FIELDS: PdfFieldSettings = {
  labelToValue: 2,
  labelToControl: 2,
  labelToHint: 1,
  hintToControl: 3,
  hints: "shown",
  hintPosition: "afterLabel"
};

export const DEFAULT_PDF_HEADINGS: PdfHeadingSettings = {
  numbered: true,
  band: "surface",
  bandPadding: 3,
  titleRule: true,
  titleRuleWidth: 1
};

export const DEFAULT_PDF_TABLE: PdfTableSettings = {
  cellPadding: 4,
  borderWidth: 0.5,
  rowMinHeight: 12,
  headerWeight: 700
};

export const DEFAULT_PDF_BOX: PdfBoxSettings = { borderWidth: 0.75, padding: 6, radius: 2 };

export const DEFAULT_PDF_PANEL: PdfPanelSettings = { borderWidth: 0.75, radius: 2, padding: 6, headerPadding: 4 };

export const DEFAULT_PDF_LIST: PdfListSettings = { indent: 12, gap: 2, bullet: "•" };

/**
 * The form look's per-type choices: a radio prints every option with the chosen one marked,
 * as the form shows it, rather than the chosen caption alone. A theme's own entries merge
 * over these; an empty entry (`radio: {}`) hands the type back to its catalog default.
 */
export const DEFAULT_PDF_COMPONENTS: Record<string, PdfThemeComponentChoice> = { radio: { rendition: "checklist" } };

/** The form look's rhythm: 8pt between fields, headings led by 12pt. */
export const DEFAULT_PDF_SPACING: Record<PdfBlock["kind"], [number, number]> = {
  heading: [12, 6],
  paragraph: [0, 4],
  labelValue: [0, 8],
  widget: [0, 8],
  checkmark: [0, 8],
  checklist: [0, 8],
  list: [0, 4],
  table: [2, 8],
  image: [2, 6],
  rule: [4, 4],
  spacer: [0, 0],
  box: [2, 8],
  group: [0, 0],
  pageBreak: [0, 0]
};

/** The required marker is the HTML engine's default (`form-texts.ts`), so a form and its PDF agree. */
export const DEFAULT_PDF_TEXTS: Required<PdfThemeTexts> = {
  yes: "Yes",
  no: "No",
  empty: "—",
  pageOf: "Page {{$page}} of {{$pages}}",
  required: "*",
  stepOf: "Step {{n}} of {{total}}",
  attachmentDescription: "Submission data",
  signatureAlt: "Signature"
};

/**
 * The engine's own PDF theme: what a form renders under when the host registers none — the
 * form look at print size. Its control border is a step darker than its panel grey, as the
 * HTML engine borders its inputs.
 */
export const DEFAULT_PDF_THEME: PdfThemeDefinition = {
  id: DEFAULT_PDF_THEME_ID,
  version: "2.0.0",
  target: "pdf",
  label: "Datum (default)",
  pdf: {
    typography: DEFAULT_PDF_TYPOGRAPHY,
    colors: { ...DEFAULT_PDF_COLORS, controlBorder: "#555555" },
    controls: DEFAULT_PDF_CONTROLS,
    choice: DEFAULT_PDF_CHOICE,
    fields: DEFAULT_PDF_FIELDS,
    headings: DEFAULT_PDF_HEADINGS,
    table: DEFAULT_PDF_TABLE,
    box: DEFAULT_PDF_BOX,
    panel: DEFAULT_PDF_PANEL,
    list: DEFAULT_PDF_LIST,
    spacing: DEFAULT_PDF_SPACING,
    texts: DEFAULT_PDF_TEXTS,
    components: DEFAULT_PDF_COMPONENTS
  }
};

/**
 * The plain document: the kernel's own settings as a theme — no frame, no bands, no
 * numbering, no captions in capitals, hints and markers left out. A host that wants a plain
 * record of the answers registers this beside the default.
 */
export const PLAIN_PDF_THEME: PdfThemeDefinition = {
  id: PLAIN_PDF_THEME_ID,
  version: "1.0.0",
  target: "pdf",
  label: "Datum (plain)",
  pdf: {
    typography: {
      body: PDF_KERNEL_FALLBACKS.typography.body,
      // The form look's weight, capitals and per-level leading taken off in so many words.
      label: { ...PDF_KERNEL_FALLBACKS.typography.label, weight: null, transform: null },
      heading: { ...PDF_KERNEL_FALLBACKS.typography.heading, lineHeights: null, weight: null },
      mono: { family: "monospace", size: 9, lineHeight: 1.35 },
      hint: null,
      option: null,
      legend: null,
      required: null,
      small: null,
      affix: null,
      stepTag: null
    },
    colors: PDF_KERNEL_FALLBACKS.colors,
    // An optional field the kernel's settings leave out must be taken away in so many words (`null`), or the form look's value fills it.
    controls: { ...PDF_KERNEL_FALLBACKS.controls, textareaRows: null, fontSize: null, maxWidth: null },
    choice: { ...PDF_KERNEL_FALLBACKS.choice, dotSize: null },
    fields: { ...PDF_KERNEL_FALLBACKS.fields, inlineLabelWidth: null },
    headings: PDF_KERNEL_FALLBACKS.headings,
    table: { ...PDF_KERNEL_FALLBACKS.table, headerFill: null, stripeFill: null },
    box: { ...PDF_KERNEL_FALLBACKS.box, fill: null },
    panel: { ...PDF_KERNEL_FALLBACKS.panel, borderColor: null, fill: null, headerFill: null },
    list: PDF_KERNEL_FALLBACKS.list,
    spacing: PDF_KERNEL_FALLBACKS.spacing,
    texts: { ...DEFAULT_PDF_TEXTS, required: "", stepOf: "" },
    // Every type back on its catalog default: a radio as the chosen caption.
    components: { radio: {} }
  }
};

/** Whether a value is a PDF theme: anything that names another target (`"builder"`, a form look from a plain-JS host) is not. */
export function isPdfTheme(theme: { readonly target?: string } | undefined): theme is PdfThemeDefinition {
  return !!theme && theme.target === "pdf";
}
