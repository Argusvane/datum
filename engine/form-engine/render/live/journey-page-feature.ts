/**
 * The live renderer's features that the journey render kit names, as types alone: a kit hands the
 * renderer its page feature (`JourneyRenderKit.pageFeature`), and the renderer's core reads its
 * type without loading the page's drawing (`journey-page.ts`) or the error summary's (`summary.ts`).
 */
import type { ErrorSummaryEntry } from "../core/error-summary.js";
import type { DrawContext, LiveFeature } from "./mount-types.js";

/**
 * A module that draws, itself, the place an entry of the summary goes to: a journey's Check answers
 * page lists the answers it is checking as rows, not fields (`render/live/journey-review.ts`).
 * Asked first, in `features` order; `undefined` leaves the entry to the field or the grid.
 */
export interface SummaryTargetFeature extends LiveFeature {
  summaryTarget?(entry: ErrorSummaryEntry, draw: DrawContext): { href: string; focus(): void } | undefined;
}

/** The feature, with the call an agent's move makes before it moves. */
export interface JourneyPageFeature extends SummaryTargetFeature {
  /**
   * The next page change moves no focus and scrolls nothing (an agent never takes focus from
   * where the person left it). Nothing is quieted while focus is inside the form: it sits on the
   * page being left, which the move removes. One-shot: the next `PAGE_CHANGED` uses it up, and
   * the returned release ends it unused (call it when the agent's call settles).
   */
  quietNextPageFocus(): () => void;
  /**
   * Whether the page drawn is where the person was put after the page they asked for was refused:
   * a polite status line (`pageRedirected`) under the heading, until the next page change ends it.
   */
  setPageRedirected(on: boolean): void;
}
