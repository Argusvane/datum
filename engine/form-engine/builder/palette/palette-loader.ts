/**
 * The command palette's loader: its chunk is fetched the first time the palette
 * opens, once per page; a failed load is tried again on the next open.
 */
import { retryingImport } from "../retrying-import.js";

export type PaletteModule = typeof import("./command-palette.js");

const chunk = /* @__PURE__ */ retryingImport(() => import("./command-palette.js"));

export function loadCommandPalette(): Promise<PaletteModule> {
  return chunk.load();
}
