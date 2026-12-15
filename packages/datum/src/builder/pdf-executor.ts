/**
 * How <datum-form-builder>'s PDF side gets its executor when the page built none: the chunk of
 * this bundle, or the module `pdf` names, with the page imagery `pdf-pages` chooses.
 */
import type { PdfBuilderModeSupport, PdfPageRasterizer } from "@argusvane/datum-engine";

import { ChunkLoadError } from "../chunk-load-error.js";
import type { IntegrityManifest } from "../integrity.js";
import {
  defaultPdfModuleUrl,
  loadPdfPageRasterizer,
  loadPdfSupport,
  resolvePdfModuleUrl,
  resolvePdfPagesModuleUrl
} from "../pdf-loader.js";
import { reportError } from "../support.js";

/** `pdf-integrity`, `pdf-pages-integrity`, `pdf-manifest` and `pdf-manifest-integrity`, trimmed; blank is unset. */
export interface PdfModulePins {
  pdf?: string | undefined;
  pages?: string | undefined;
  manifest?: string | undefined;
  manifestIntegrity?: string | undefined;
}

/**
 * How the executor arrives when the page built none: the chunk of this bundle (`spec` absent or
 * `"auto"`), or the module a URL names. Fonts come from `fonts/` beside whichever it is.
 * The page imagery for template areas follows the same choice — the chunk of
 * this bundle, or `datum-pdf-pages.js` beside the module named — unless `pagesSpec` names
 * another URL or is `"off"`; it is fetched with the executor and, failing, left out, which
 * the area editor shows as blank sheets (`element` hears why).
 */
export function pdfExecutorLoader(
  element: HTMLElement,
  pdfSpec: string | undefined,
  pdfPagesSpec: string | undefined,
  pin: PdfModulePins
): () => Promise<PdfBuilderModeSupport> {
  const spec = pdfSpec?.trim();
  const pagesSpec = pdfPagesSpec?.trim();
  const withPages = (
    support: PdfBuilderModeSupport,
    pages: () => Promise<PdfPageRasterizer>
  ): Promise<PdfBuilderModeSupport> =>
    pagesSpec === "off"
      ? Promise.resolve(support)
      : pages().then(
          (rasterizer) => ({ ...support, pages: rasterizer }),
          (cause: unknown) => {
            // The imagery module is missing: the area editor must say so ("Page images
            // unavailable (reason), blank sheets"), not draw blank sheets as if none were
            // asked for, and the page hears it. A rasterizer that refuses
            // to open is how the editor learns the reason.
            reportError(element, "file.unavailable", "The PDF page images could not be loaded", cause);
            const reason = cause instanceof Error ? cause.message : String(cause);
            return { ...support, pages: { open: () => Promise.reject(new Error(reason)) } };
          }
        );
  // A module held to a hash is always `datum-pdf.js` (or `datum-pdf-pages.js`) by URL: this
  // bundle's own chunks are pinned by the page's import map, not by these attributes.
  const { pdf: pdfIntegrity, pages: pagesIntegrity, manifest, manifestIntegrity } = pin;
  const pdfByUrl = (spec !== undefined && spec !== "" && spec !== "auto") || pdfIntegrity !== undefined;
  const pagesByUrl =
    pdfByUrl || (pagesSpec !== undefined && pagesSpec !== "" && pagesSpec !== "auto") || pagesIntegrity !== undefined;
  const pdfModuleUrl = pdfByUrl ? resolvePdfModuleUrl(spec ?? "auto") : defaultPdfModuleUrl();
  // This bundle's chunks find their files beside the bundle, as datum-pdf.js beside it would.
  const ownOptions = (): Promise<{ manifest?: IntegrityManifest }> =>
    manifestIntegrity === undefined
      ? Promise.resolve({})
      : import("../integrity.js").then(({ pinnedModuleOptions }) =>
          pinnedModuleOptions(defaultPdfModuleUrl(), { manifest, manifestIntegrity })
        );
  // Either way the support is built once and shared: a preview or a PDF setting that assigns the
  // side its support again reuses it, and a failed load is forgotten, so the next use tries again.
  // The bundle's own executor is two chunks a host deletes together, the small one that keeps the
  // shared support and the executor it loads: either missing is a ChunkLoadError naming the executor.
  const missing = (error: unknown): never => {
    throw new ChunkLoadError("The PDF executor (datum-builder-pdf-*.js)", error);
  };
  const support = pdfByUrl
    ? () => loadPdfSupport(spec ?? "auto", { integrity: pdfIntegrity, manifest, manifestIntegrity })
    : () =>
        import("../builder-pdf-support.js").then(
          (module) => module.loadBundledPdfSupport({ manifest, manifestIntegrity }, ownOptions, missing),
          missing
        );
  const pages = pagesByUrl
    ? () =>
        loadPdfPageRasterizer(resolvePdfPagesModuleUrl(pagesSpec, pdfModuleUrl), {
          integrity: pagesIntegrity,
          manifest,
          manifestIntegrity
        })
    : () =>
        Promise.all([import("../pdf-pages.js"), ownOptions()]).then(([module, options]) =>
          module.createPdfPageRasterizer(options)
        );
  return () => support().then((loaded) => withPages(loaded, pages));
}
