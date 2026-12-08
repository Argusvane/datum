/**
 * The Logic surface's loader: its chunk is fetched the first time the author opens
 * Logic, once per page. A failed load is tried again on the next call rather than remembered, so
 * Retry on the failure card works (the journeys designer's rule).
 */
import { loadChunk } from "../retrying-import.js";

export type LogicSurfaceModule = typeof import("./logic-surface.js");

const chunk = { fetch: () => import("./logic-surface.js") };

export function loadLogicSurface(): Promise<LogicSurfaceModule> {
  return loadChunk(chunk);
}
