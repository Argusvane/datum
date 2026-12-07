/**
 * The Journeys and PDF overviews' loader: its chunk
 * is fetched the first time the author opens either overview, once per page; a failed load is
 * tried again on the next call (Retry on the failure card).
 */
import { retryingImport } from "../retrying-import.js";

export type OverviewSurfaceModule = typeof import("./overview-surface.js");

const chunk = /* @__PURE__ */ retryingImport(() => import("./overview-surface.js"));

export function loadOverviewSurface(): Promise<OverviewSurfaceModule> {
  return chunk.load();
}
