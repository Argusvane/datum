/**
 * PDF themes: a `PdfThemeDefinition` (`target: "pdf"`) with a
 * `pdf` block — page defaults, typography, colours, the geometry of the paper form (the control
 * box, the choice marks, the field rhythm, headings, tables, boxes, panels, lists, spacing),
 * per-component-type choices and the words a document needs. It registers in the PDF theme
 * registry (pdf-theme-registry.ts), keyed by id. Nothing is derived from a form look: a design
 * system's binding suggests a PDF theme, and a host registers it.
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
 * The defaults and shipped themes are in pdf-theme-defaults.ts and the
 * PDF theme registry and the id lookup in pdf-theme-registry.ts, both re-exported below; what is
 * left here (the faces a theme ships, `resolvePdfTheme`, a type's choice) with the merge
 * (pdf-theme-merge.ts), the scale (pdf-theme-scale.ts) and `selectPdfTheme` (pdf-theme-select.ts)
 * is the resolution a document render needs, and loads with the PDF service.
 */
import type { ThemeFontFace } from "../../core/schema/contracts.js";
import {
  resolvePdfConformance,
  resolvePdfOutputIntentConfiguration,
  type PdfPageSetup
} from "../../core/schema/pdf-layout.js";
import type { PdfWarning } from "./pdf-document.js";
import {
  DEFAULT_PDF_THEME,
  DEFAULT_PDF_THEME_ID,
  PDF_KERNEL_FALLBACKS,
  PLAIN_PDF_THEME,
  isPdfTheme,
  type PdfThemeComponentChoice,
  type PdfThemeDefinition,
  type PdfThemeSettings,
  type ResolvedPdfTheme
} from "./pdf-theme-defaults.js";
import { isRecord } from "../../core/util/values.js";
import {
  mergeBox,
  mergeChoice,
  mergeColors,
  mergeComponents,
  mergeControls,
  mergeFields,
  mergeHeadings,
  mergeList,
  mergePanel,
  mergeSpacing,
  mergeTable,
  mergeTexts,
  mergeTypography,
  positive
} from "./pdf-theme-merge.js";
import { scaleTheme } from "./pdf-theme-scale.js";

export * from "./pdf-theme-defaults.js";
export * from "./pdf-theme-registry.js";
export { pdfStyleWarning, readPdfComponentStyle } from "./pdf-theme-merge.js";
export {
  selectPdfTheme,
  type PdfBindingSuggestion,
  type PdfThemeSelection,
  type PdfThemeSelectionOptions
} from "./pdf-theme-select.js";

/**
 * The theme a PDF renders under, defaults filled in. A theme that is not a PDF theme (a host
 * that passed another target by habit) contributes nothing: a form's CSS has no meaning on
 * paper, so the result is the engine default rather than a guess. A component style field of the
 * wrong kind is dropped and `warn` told (`style.invalid`), as {@link readPdfComponentStyle} reads it.
 */
export function resolvePdfTheme(
  theme: PdfThemeDefinition | { readonly target?: string } | undefined,
  warn?: (warning: PdfWarning) => void
): ResolvedPdfTheme {
  const settings: PdfThemeSettings =
    isPdfTheme(theme) && isRecord(theme.pdf) ? theme.pdf : (DEFAULT_PDF_THEME.pdf ?? {});
  const resolved: ResolvedPdfTheme = {
    id: isPdfTheme(theme) ? theme.id : DEFAULT_PDF_THEME_ID,
    page: isRecord(settings.page) ? (settings.page as Partial<PdfPageSetup>) : undefined,
    typography: mergeTypography(settings.typography),
    colors: mergeColors(settings.colors),
    controls: mergeControls(settings.controls),
    choice: mergeChoice(settings.choice),
    fields: mergeFields(settings.fields),
    headings: mergeHeadings(settings.headings),
    table: mergeTable(settings.table),
    box: mergeBox(settings.box),
    panel: mergePanel(settings.panel),
    list: mergeList(settings.list),
    spacing: mergeSpacing(settings.spacing),
    components: mergeComponents(settings.components, warn),
    texts: mergeTexts(settings.texts),
    tagged: typeof settings.tagged === "boolean" ? settings.tagged : undefined,
    pdfa: resolvePdfConformance({ pdfa: settings.pdfa })?.pdfa,
    outputIntent: resolvePdfOutputIntentConfiguration(settings.outputIntent)
  };
  const scale = positive(settings.scale);
  return scale !== undefined && scale !== 1 ? scaleTheme(resolved, scale) : resolved;
}

/**
 * The faces a theme ships (`assets.fonts`), malformed entries dropped; empty for a theme that
 * ships none.
 */
export function themeFontFaces(theme: PdfThemeDefinition | undefined): ThemeFontFace[] {
  const fonts = theme?.assets?.fonts as unknown;
  if (!Array.isArray(fonts)) {
    return [];
  }
  const out: ThemeFontFace[] = [];
  for (const entry of fonts) {
    if (
      !isRecord(entry) ||
      typeof entry.family !== "string" ||
      entry.family === "" ||
      typeof entry.file !== "string" ||
      entry.file === ""
    ) {
      continue;
    }
    const coverage = Array.isArray(entry.coverage)
      ? entry.coverage.filter((tag: unknown): tag is string => typeof tag === "string" && tag !== "")
      : undefined;
    out.push({
      family: entry.family,
      file: entry.file,
      ...(positive(entry.weight) !== undefined ? { weight: entry.weight as number } : {}),
      ...(entry.style === "normal" || entry.style === "italic" ? { style: entry.style } : {}),
      ...(coverage && coverage.length > 0 ? { coverage } : {})
    });
  }
  return out;
}

/** The theme's choice for a type: its own entry over the wildcard, style merged the same way. */
export function pdfThemeChoiceFor(theme: ResolvedPdfTheme, type: string): PdfThemeComponentChoice {
  const wildcard = theme.components["*"] ?? {};
  const own = theme.components[type] ?? {};
  const style = { ...(wildcard.style ?? {}), ...(own.style ?? {}) };
  const rendition = own.rendition ?? wildcard.rendition;
  return {
    ...(rendition !== undefined ? { rendition } : {}),
    ...(Object.keys(style).length > 0 ? { style } : {})
  };
}
