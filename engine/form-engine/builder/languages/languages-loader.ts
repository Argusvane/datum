/**
 * The Languages surface's loader: its chunk is fetched the first time the author
 * opens Languages, once per page; a failed load is tried again on the next call (Retry on the
 * failure card).
 */
import { retryingImport } from "../retrying-import.js";

export type LanguagesSurfaceModule = typeof import("./languages-surface.js");

const chunk = /* @__PURE__ */ retryingImport(() => import("./languages-surface.js"));

export function loadLanguagesSurface(): Promise<LanguagesSurfaceModule> {
  return chunk.load();
}
