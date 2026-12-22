/**
 * The catalog's small readers: what a layout is called, the layouts a configuration declares and
 * the one a "Download PDF" prints. They reach no PDF theme and no derived layout, so the
 * rename follow (`seed-follow.ts`, which the builder loads at first while the PDF mode is not
 * registered) and the Overview chunk can read the catalog without the editing side's
 * `deriveDefaultPdfLayout`; `layout-catalog.ts` re-exports them.
 */
import { addressOf, resolveText, type TextSources } from "../../core/localization/translations.js";
import type { PdfConfiguration, PdfLayoutDocument } from "../../core/schema/pdf-layout.js";

/**
 * What a layout is called: its name in `locale` (the string, or its translation at
 * `pdf › <id> › name`), else its id, the way the renderer's picker shows it. `sources` are the
 * definition's translations and the host's catalog; without them the name is the one
 * authored.
 */
export function pdfLayoutLabel(layout: PdfLayoutDocument, locale: string, sources: TextSources = {}): string {
  if (typeof layout.name !== "string" || layout.name === "") {
    return layout.id;
  }
  return resolveText(layout.name, addressOf.pdf(layout.id, ["name"]), locale, sources) || layout.id;
}

/** The layouts a configuration declares, in order — every one, unvalidated, since the catalog edits them as they are. */
export function pdfLayoutsOf(configuration: PdfConfiguration | undefined): PdfLayoutDocument[] {
  return configuration?.layouts ?? [];
}

/**
 * The layout a "Download PDF" with no further choice produces when no layout's `when` holds:
 * the declared default when it names a layout the configuration has, else the first — the
 * rule `findPdfLayout` applies.
 */
export function effectivePdfDefaultLayoutId(configuration: PdfConfiguration | undefined): string | undefined {
  const layouts = pdfLayoutsOf(configuration);
  const declared = configuration?.defaultLayoutId;
  if (declared !== undefined && layouts.some((layout) => layout.id === declared)) {
    return declared;
  }
  return layouts[0]?.id;
}
