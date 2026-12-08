import type { IntegrityManifest } from "./integrity.js";
import type { DatumPdfSupport } from "./pdf.js";

/**
 * The PDF executor `<datum-form-builder>` carries as a chunk of its own bundle (`pdf.ts`, built
 * as `datum-builder-pdf-*.js`), for a builder whose `pdf` attribute names no module by URL: Try
 * it's Preview PDF and the PDF side render through it. Only the builder imports this module, and
 * only when a PDF is first asked for, so neither the form bundle, which loads the PDF module by
 * URL alone (`pdf-loader.ts`), nor the builder a page loads first carries it.
 *
 * The support is built once per page and manifest pin, font pack included, and shared by every
 * builder on the page, as `loadPdfSupport` shares a module loaded by URL. A failure is
 * forgotten, so the next use (another preview, the side's Retry) loads again.
 */

/** The page's support loads, by manifest pin; made on the first load, so importing this module runs nothing. */
let loads: Map<string, Promise<DatumPdfSupport>> | undefined;

/**
 * The bundled executor's support under a manifest pin: `manifest` and `manifestIntegrity` as the
 * builder's `pdf-manifest` and `pdf-manifest-integrity` hold them (trimmed, blank unset), and
 * `options` what the executor is built with under them (the checked fetch of its fonts). A chunk
 * that is not there (deleted from the server, blocked, a 404) rejects with what `missing` throws
 * for the browser's error (the builder's `ChunkLoadError` naming the executor); in the module
 * build the import goes through the retrying loader (vite.config.ts).
 */
export function loadBundledPdfSupport(
  pin: { manifest?: string | undefined; manifestIntegrity?: string | undefined },
  options: () => Promise<{ manifest?: IntegrityManifest }>,
  missing: (error: unknown) => never
): Promise<DatumPdfSupport> {
  // The manifest's URL matters only when it is held to a hash: unpinned, the options are none.
  const key = pin.manifestIntegrity === undefined ? "" : `${pin.manifest ?? ""}\n${pin.manifestIntegrity}`;
  loads ??= new Map();
  let load = loads.get(key);
  if (!load) {
    const pending = Promise.all([import("./pdf.js").catch(missing), options()]).then(([module, built]) =>
      module.createPdfSupport(built)
    );
    pending.catch(() => {
      if (loads?.get(key) === pending) {
        loads.delete(key);
      }
    });
    loads.set(key, pending);
    load = pending;
  }
  return load;
}
