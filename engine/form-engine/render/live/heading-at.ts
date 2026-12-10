import type { Lit, TemplateResult } from "./lit.js";

/** A heading of `level`, clamped to what HTML has. */
export function headingAt(
  lit: Lit,
  level: number,
  props: { id?: string | undefined; className: string; focusable?: boolean; journey?: boolean },
  content: TemplateResult | string
): TemplateResult {
  const { html, ifDefined, nothing } = lit;
  const id = ifDefined(props.id);
  const tabindex = props.focusable === true ? "-1" : nothing;
  const journey = props.journey === true ? "" : nothing;
  switch (Math.min(6, Math.max(1, Math.round(Number.isFinite(level) ? level : 1)))) {
    case 1:
      return html`<h1 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h1>`;
    case 2:
      return html`<h2 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h2>`;
    case 3:
      return html`<h3 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h3>`;
    case 4:
      return html`<h4 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h4>`;
    case 5:
      return html`<h5 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h5>`;
    default:
      return html`<h6 id=${id} class=${props.className} tabindex=${tabindex} data-journey-heading=${journey}>${content}</h6>`;
  }
}
