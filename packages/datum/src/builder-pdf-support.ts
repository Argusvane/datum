import { ChunkLoadError } from "./chunk-load-error.js";
import type { IntegrityManifest } from "./integrity.js";
import type { DatumPdfSupport } from "./pdf.js";

/**
 * The PDF executor `<datum-form-builder>` carries as a chunk of its own bundle (`pdf.ts`, built
 * as `datum-builder-pdf-*.js`), for a builder whose `pdf` attribute names no module by URL: Try
 * it's Preview PDF and the PDF side render through it. Only the builder imports this module, so
 * the form bundle, which loads the PDF module by URL alone (`pdf-loader.ts`), carries no
 * reference to the chunk.
 *
 * The support is built once per page and manifest pin, font pack included, and shared by every
 * builder on the page, as `loadPdfSupport` shares a module loaded by URL. A failure is
 * forgotten, so the next use (another preview, the side's Retry) loads again.
 */

/** The page's support loads, by manifest pin; made on the first load, so importing this module runs nothing. */
let loads: Map<string, Promise<DatumPdfSupport>> | undefined;

/** The ChunkLoadError's subject: the bundle's own executor chunk. */
const SUBJECT = "The PDF executor (datum-builder-pdf-*.js)";

/**
 * The bundled executor's support under a manifest pin: `manifest` and `manifestIntegrity` as the
 * builder's `pdf-manifest` and `pdf-manifest-integrity` hold them (trimmed, blank unset), and
 * `options` what the executor is built with under them (the checked fetch of its fonts). A chunk
 * that is not there (deleted from the server, blocked, a 404) rejects as a `ChunkLoadError`
 * naming it, with the browser's error as `cause`; in the module build the import goes through the
 * retrying loader (vite.config.ts).
 */
export function loadBundledPdfSupport(
  pin: { manifest?: string | undefined; manifestIntegrity?: string | undefined },
  options: () => Promise<{ manifest?: IntegrityManifest }>
): Promise<DatumPdfSupport> {
  // The manifest's URL matters only when it is held to a hash: unpinned, the options are none.
  const key = pin.manifestIntegrity === undefined ? "" : `${pin.manifest ?? ""}\n${pin.manifestIntegrity}`;
  loads ??= new Map();
  let load = loads.get(key);
  if (!load) {
    const pending = Promise.all([
      import("./pdf.js").catch((error: unknown): never => {
        throw new ChunkLoadError(SUBJECT, error);
      }),
      options()
    ]).then(([module, built]) => module.createPdfSupport(built));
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
