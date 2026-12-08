/**
 * The Print workspace's loader: its chunk is fetched the first time the author opens Print, once
 * per page; a failed load is tried again on the next call (Retry on the failure card).
 */
import { loadChunk } from "../retrying-import.js";

export type PrintSurfaceModule = typeof import("./print-surface.js");

const chunk = { fetch: () => import("./print-surface.js") };

export function loadPrintSurface(): Promise<PrintSurfaceModule> {
  return loadChunk(chunk);
}
