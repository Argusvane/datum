/**
 * The Print workspace's loader: its chunk is fetched the first time the author opens Print, once
 * per page; a failed load is tried again on the next call (Retry on the failure card).
 */
import { retryingImport } from "../retrying-import.js";

export type PrintSurfaceModule = typeof import("./print-surface.js");

const chunk = /* @__PURE__ */ retryingImport(() => import("./print-surface.js"));

export function loadPrintSurface(): Promise<PrintSurfaceModule> {
  return chunk.load();
}
