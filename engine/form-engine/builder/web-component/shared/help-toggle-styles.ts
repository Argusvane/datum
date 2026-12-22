/**
 * A setting's name with its "?" and the help the "?" opens, for every stylesheet that draws the
 * inspector's rows (the inspector's own, the Print workspace's card, Data's). A property with a description
 * gets a "?" beside its label; the text is one click away (or a hover, through the button's title)
 * rather than always on screen: most rows do not need it, and a panel of hints would bury the
 * controls. See labeledRowHtml. The toggle is a 24px round chip (WCAG 2.5.8's floor). While its
 * note is open it is switched on, in the pale accent with an accent edge (3:1 and more on the
 * panel, its "?" 4.5:1 and more on the tint), not a solid fill: with every note open a column of
 * dark dots was the heaviest thing in the panel. In forced colours it keeps an edge, its only
 * outline there, and an open one is ringed in Highlight.
 */
export const HELP_TOGGLE_STYLES = `
  .property-label { display: flex; align-items: center; gap: var(--db-space-1); }
  .property-help-toggle {
    flex: none; inline-size: 24px; block-size: 24px; min-inline-size: 24px; min-block-size: 24px; padding: 0;
    border-radius: var(--db-radius-pill); border: 0;
    background: var(--db-surface-sunken); color: var(--db-ink-muted); font: inherit; font-size: var(--db-text-xs); font-weight: 600;
    line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
    transition: background-color var(--db-motion-fast) var(--db-ease), color var(--db-motion-fast) var(--db-ease);
  }
  .property-help-toggle:hover { background: var(--db-surface-hover); color: var(--db-ink); }
  .property-help-toggle[aria-expanded="true"] { background: var(--db-accent-soft); color: var(--db-accent-text); box-shadow: inset 0 0 0 var(--db-border-w) var(--db-accent); }
  @media (forced-colors: active) {
    .property-help-toggle { border: var(--db-border-w) solid ButtonText; }
    .property-help-toggle[aria-expanded="true"]:not(:focus-visible) { outline: 2px solid Highlight; outline-offset: -2px; }
  }
  /* The phone's 44px target, drawn around the 24px chip on ::before: Data's carries a tooltip on ::after. */
  :host([data-phone]) .property-help-toggle { position: relative; }
  :host([data-phone]) .property-help-toggle::before { content: ""; position: absolute; inset: -10px; }
  .property-help { margin: 0; font-size: var(--db-text-sm); line-height: 1.4; color: var(--db-ink-muted); }
`;
