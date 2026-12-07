/**
 * The Header & footer panel's loader. The panel's body is a
 * chunk of its own, fetched the first time the author opens the panel (or a shell connects with
 * the panel remembered open under `persist-panels`: that is the host's own state, so the chunk is
 * fetched at connect then), once per page. A failed load is forgotten so the next call tries
 * again (Retry on the panel's failure card), as the Logic and Data surfaces' loaders do.
 *
 * Nothing here imports the panel's module statically: a value import would put it back in the
 * builder's entry chunk. The tag is repeated here for the same reason.
 */
import { retryingImport } from "../retrying-import.js";

export type ChromePanelModule = typeof import("./builder-chrome-panel.js");

/** Same as `DATUM_BUILDER_CHROME_PANEL_TAG`, which lives in the lazy module. */
export const CHROME_PANEL_TAG = "datum-builder-chrome-panel";

const chunk = /* @__PURE__ */ retryingImport(() => import("./builder-chrome-panel.js"));

/** The panel's module, fetched once. Does not define the element: the shell does, when it is ready to feed it. */
export function loadChromePanel(): Promise<ChromePanelModule> {
  return chunk.load();
}

/** The module once a load has finished, so a shell drawn after it wires the panel at once. */
export function chromePanelLoaded(): ChromePanelModule | undefined {
  return chunk.loaded();
}
