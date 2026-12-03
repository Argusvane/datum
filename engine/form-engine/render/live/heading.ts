/**
 * The one heading element every part of the live form draws: the form's title and chrome
 * headings, a container's legend heading, a journey page's heading, the error summary's and the
 * Check answers list's. HTML has six heading elements and a template names its tag, so the level
 * picks one of six templates; each carries the same attributes, and one left out is not written.
 */
import type { View } from "./contract.js";
import { html, nothing, type TemplateResult } from "./lit.js";

/** What a heading carries besides its level and content. */
export interface HeadingMarks {
  className: string;
  /** The id a link, an `aria-labelledby` or a focus move names. */
  id?: string | undefined;
  /** The chrome part it draws (`data-chrome-part`), by which the chrome finds it. */
  part?: string | undefined;
  /** `tabindex="-1"`: a target for the renderer's focus, out of the tab order. */
  focusable?: boolean | undefined;
  /** `data-journey-heading`: a journey page's own heading. */
  journey?: boolean | undefined;
}

/**
 * The level as one HTML has (1 to 6): a form nested deep still gets a real heading, and a level
 * that is not a finite number reads as `fallback`.
 */
export function headingLevelOf(level: number, fallback = 2): 1 | 2 | 3 | 4 | 5 | 6 {
  return Math.min(6, Math.max(1, Math.round(Number.isFinite(level) ? level : fallback))) as 1 | 2 | 3 | 4 | 5 | 6;
}

/** A heading element at `level` ({@link headingLevelOf}) with the marks given. */
export function headingElement(
  level: number,
  marks: HeadingMarks,
  content: View | string,
  fallback = 2
): TemplateResult {
  const id = marks.id ?? nothing;
  const part = marks.part ?? nothing;
  const tabindex = marks.focusable === true ? "-1" : nothing;
  const journey = marks.journey === true;
  const className = marks.className;
  switch (headingLevelOf(level, fallback)) {
    case 1:
      return html`<h1 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h1>`;
    case 2:
      return html`<h2 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h2>`;
    case 3:
      return html`<h3 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h3>`;
    case 4:
      return html`<h4 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h4>`;
    case 5:
      return html`<h5 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h5>`;
    default:
      return html`<h6 id=${id} class=${className} tabindex=${tabindex} data-chrome-part=${part} ?data-journey-heading=${journey}>${content}</h6>`;
  }
}
