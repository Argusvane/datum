/**
 * Which PDF theme a document renders under: the render call's, the layout's, the host's, the one
 * the form's binding suggests, or the engine default, each rung that cannot answer saying why.
 */
import type { PdfWarning } from "./pdf-document.js";
import type { PdfThemeLookup } from "./pdf-theme-registry.js";
import {
  DEFAULT_PDF_THEME,
  DEFAULT_PDF_THEME_ID,
  PLAIN_PDF_THEME,
  PLAIN_PDF_THEME_ID,
  isPdfTheme
} from "./pdf-theme-defaults.js";
import type { PdfThemeDefinition } from "./pdf-theme-types.js";

/** What a design-system binding says about paper: a suggestion, never a derivation. */
export interface PdfBindingSuggestion {
  /** The binding's id, for the warnings. */
  id: string;
  /** The PDF theme to print under when the host names none: an id the host's registry holds, or the theme itself. */
  pdfTheme?: string | PdfThemeDefinition | undefined;
}

export interface PdfThemeSelectionOptions {
  /** The theme the render call asks for by id; wins over everything. */
  themeId?: string | undefined;
  /** The theme the layout names (`PdfGeneratedLayout.theme`). */
  layoutThemeId?: string | undefined;
  /** The host's default PDF theme object, for a document that names none. */
  theme?: PdfThemeDefinition | undefined;
  /**
   * The binding the form is drawn by and the PDF theme it suggests. Read only when nothing above
   * answers: the document then prints under the suggestion (an id looked up through
   * `resolveTheme`, or the theme object itself) rather than the engine's own look.
   */
  binding?: PdfBindingSuggestion | undefined;
  resolveTheme?: PdfThemeLookup | undefined;
}

export interface PdfThemeSelection {
  /** The theme object to render under; `undefined` means the engine default. */
  theme: PdfThemeDefinition | undefined;
  /** Which rung answered. */
  source: "call" | "layout" | "host" | "binding" | "default";
  /** One `theme.notFound` per id that nothing could supply and one `theme.notPdf` per theme of another target. */
  warnings: PdfWarning[];
}

function blankId(id: string | undefined): boolean {
  return id === undefined || id.trim() === "";
}

/** The engine's built-in PDF themes by id: `datum-pdf` and `datum-plain`. */
function builtInPdfTheme(id: string): PdfThemeDefinition | undefined {
  if (id === DEFAULT_PDF_THEME_ID) {
    return DEFAULT_PDF_THEME;
  }
  return id === PLAIN_PDF_THEME_ID ? PLAIN_PDF_THEME : undefined;
}

/**
 * The theme a document renders under: the render call's `themeId`, then the layout's `theme`,
 * then the host's default object, then the PDF theme the form's binding suggests, then the
 * engine default (`datum-pdf`). Nothing is derived from a form look. A rung that cannot answer
 * says why and the next one answers, so a layout authored against one host's registry still
 * prints on another:
 *
 * - `theme.notFound`: an id nothing supplies (neither the host's lookup nor the engine's own
 *   `datum-pdf` / `datum-plain`), which is also what a layout naming a PDF theme that no longer
 *   exists gets;
 * - `theme.notPdf`: a theme whose target is not `"pdf"`, refused at every rung.
 */
export function selectPdfTheme(options: PdfThemeSelectionOptions): PdfThemeSelection {
  const warnings: PdfWarning[] = [];
  const accept = (theme: PdfThemeDefinition | undefined, asked: string): PdfThemeDefinition | undefined => {
    if (theme === undefined) {
      return undefined;
    }
    if (!isPdfTheme(theme)) {
      warnings.push({
        code: "theme.notPdf",
        message: `"${(theme as { id?: string }).id ?? "(no id)"}" (asked for by ${asked}) is not a PDF theme; a form look is never printed from. The next rung was used.`
      });
      return undefined;
    }
    return theme;
  };
  const lookUp = (id: string, asked: string): PdfThemeDefinition | undefined => {
    // The engine's own two answer by id with no host lookup (the program has none), so a layout
    // that names `datum-pdf` keeps it even where a host default would otherwise win.
    const raw = options.resolveTheme?.(id) ?? builtInPdfTheme(id);
    if (raw === undefined) {
      warnings.push({
        code: "theme.notFound",
        message: `No PDF theme "${id}" is registered (asked for by ${asked}); the next rung was used.`
      });
      return undefined;
    }
    return accept(raw, asked);
  };

  if (!blankId(options.themeId)) {
    const theme = lookUp(options.themeId!, "the render call");
    if (theme) {
      return { theme, source: "call", warnings };
    }
  }
  if (!blankId(options.layoutThemeId)) {
    const theme = lookUp(options.layoutThemeId!, "the layout");
    if (theme) {
      return { theme, source: "layout", warnings };
    }
  }
  const host = accept(options.theme, "the host");
  if (host) {
    return { theme: host, source: "host", warnings };
  }
  const suggested = options.binding?.pdfTheme;
  if (suggested !== undefined) {
    const asked = `binding "${options.binding!.id}"`;
    let theme: PdfThemeDefinition | undefined;
    if (typeof suggested === "string") {
      theme = blankId(suggested) ? undefined : lookUp(suggested, asked);
    } else {
      theme = accept(suggested, asked);
    }
    if (theme) {
      return { theme, source: "binding", warnings };
    }
  }
  return { theme: undefined, source: "default", warnings };
}
