/**
 * The Data surface's loader: its chunk is fetched the first time the author opens
 * Data, once per page; a failed load is tried again on the next call (Retry on the failure card).
 */
import { loadChunk } from "../retrying-import.js";

export type DataSurfaceModule = typeof import("./data-surface.js");

const chunk = { fetch: () => import("./data-surface.js") };

export function loadDataSurface(): Promise<DataSurfaceModule> {
  return loadChunk(chunk);
}
