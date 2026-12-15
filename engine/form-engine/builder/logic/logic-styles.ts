/**
 * The Logic surface's look, on the studio tokens: the filters, the list and the editor as
 * three cards over the backdrop, the editor folding over the list under 900px of surface. The
 * formula box's own rules come from `formula-editor-styles.ts`, appended after these.
 */
import { SR_ONLY } from "../web-component/shared/sr-only.js";

export const LOGIC_STYLES = `
  :host { display: block; height: 100%; min-height: 0; container-type: inline-size; }
  .logic {
    box-sizing: border-box; height: 100%; min-height: 0; padding: var(--db-gap, 12px);
    display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: var(--db-gap, 12px);
    font-family: var(--db-font); font-size: var(--db-text-md); color: var(--db-ink);
  }
  .logic[data-editing] { grid-template-columns: 220px minmax(0, 1fr) minmax(var(--db-editor-min), var(--db-editor-max)); }
  .sr-only { ${SR_ONLY} }
  .muted { color: var(--db-ink-muted); }
  .small { font-size: var(--db-text-sm); }
  .logic-filters { align-self: start; padding: var(--db-space-2); display: grid; gap: var(--db-space-2); }
  .filter-list { display: grid; gap: 2px; }
  .filter {
    display: flex; justify-content: space-between; align-items: center; gap: var(--db-space-2);
    min-block-size: 36px; padding: 0 var(--db-space-3); border: 0; border-radius: var(--db-radius-md);
    background: transparent; color: var(--db-ink); font: inherit; font-weight: 500; cursor: pointer; text-align: start;
  }
  .filter:hover { background: var(--db-surface-hover); }
  .filter[aria-pressed="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
  .filter-count { font-size: var(--db-text-sm); opacity: .85; font-variant-numeric: tabular-nums; }
  .filter:focus-visible, .rule:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; }
  .new-rule { position: relative; }
  .new-rule-btn { width: 100%; }
  /* The shared menu (.menu, .menu-item), dropped from its button; each item is a name over its hint. */
  .new-menu, .run-menu { position: absolute; inset-inline: 0; top: calc(100% + var(--db-space-1)); }
  .new-menu .menu-item, .run-menu .menu-item { display: grid; gap: 2px; justify-content: stretch; padding-block: var(--db-space-2); }
  .new-menu .menu-item span, .run-menu .menu-item span { color: var(--db-ink-muted); font-size: var(--db-text-sm); }
  .run-menu .menu-item[aria-checked="true"] { background: var(--db-surface-sunken); }
  .logic-list { min-height: 0; overflow: auto; display: grid; align-content: start; gap: var(--db-space-4); padding-inline-end: 2px; }
  .flow { padding: var(--db-space-3) var(--db-space-4); }
  .flow-title { margin: 0 0 var(--db-space-2); font-weight: 600; }
  .flow-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--db-space-2); }
  .flow-step {
    display: inline-flex; align-items: center; gap: var(--db-space-2); padding: var(--db-space-1) var(--db-space-3) var(--db-space-1) var(--db-space-1);
    border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-pill); background: var(--db-surface);
  }
  .flow-step--conditional { border-style: dashed; }
  .flow-index { display: grid; place-items: center; inline-size: 22px; block-size: 22px; border-radius: 50%; background: var(--db-surface-sunken); font-size: var(--db-text-sm); font-weight: 600; }
  /* A diagnostic is the shared note (.note, its tone) laid out as a row: a mark, the words, Show them. */
  .diagnostic { display: flex; align-items: center; gap: var(--db-space-3); padding: var(--db-space-3) var(--db-space-4); }
  .diagnostic p { margin: 0; flex: 1; }
  .diag-mark { display: grid; place-items: center; inline-size: 22px; block-size: 22px; border-radius: 50%; background: var(--db-warn); color: var(--db-surface); font-weight: 700; flex: none; }
  .diagnostic[data-tone="error"] .diag-mark { background: var(--db-danger); }
  .spot-note { margin: 0; }
  .rule-group h3 { margin: 0 0 var(--db-space-2); font-size: var(--db-text-sm); font-weight: 600; color: var(--db-ink-muted); }
  .rules { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--db-space-2); }
  .rule-row { display: flex; align-items: center; gap: var(--db-space-2); flex-wrap: wrap; }
  .rule {
    position: relative; flex: 1 1 320px; min-width: 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; text-align: start;
    padding: var(--db-space-3) var(--db-space-4); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg);
    background: var(--db-surface); color: var(--db-ink); font: inherit; cursor: pointer;
  }
  .rule:hover { border-color: var(--db-line-input); }
  .rule--selected { border-color: var(--db-selected); box-shadow: 0 0 0 1px var(--db-selected); }
  .rule--readonly { background: var(--db-surface-sunken); }
  .rule--secret .word:last-child { font-style: italic; }
  .verb { font-weight: 600; }
  .word { color: var(--db-ink-muted); }
  /* A field in a sentence is the shared .ref-chip; a value, a document and a formula are the same chip in another fill. */
  .token--value { background: var(--db-surface-sunken); color: var(--db-ink); }
  .token--unknown { background: var(--db-danger-soft); color: var(--db-danger); text-decoration: underline wavy; text-underline-offset: 3px; }
  .with-mark { display: inline-flex; align-items: center; }
  .token--document { background: var(--db-surface-sunken); color: var(--db-ink); border: var(--db-border-w) solid var(--db-line-input); }
  .token--expr { font-family: var(--db-font-mono); border-radius: var(--db-radius-sm); background: var(--db-surface-sunken); color: var(--db-ink); }
  .chip { display: inline-flex; align-items: center; gap: 6px; min-block-size: 24px; padding: 0 var(--db-space-2); border-radius: var(--db-radius-pill); background: var(--db-surface-sunken); font-size: var(--db-text-sm); white-space: nowrap; }
  .chip--secret { background: var(--db-ink); color: var(--db-surface); }
  .chip--fixed { justify-self: start; min-block-size: 36px; padding: 0 var(--db-space-3); }
  /* The Pinned-by line: the tests that read this rule as buttons, or a way to write one. */
  .pins-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-2); margin: 0; font-size: var(--db-text-sm); }
  .pins-line .row-label { font-weight: 500; }
  .chip--pin { min-block-size: 30px; border: var(--db-border-w) solid var(--db-line-card); background: var(--db-surface); font: inherit; font-size: var(--db-text-sm); cursor: pointer; color: var(--db-ink); }
  .chip--pin:hover { background: var(--db-surface-hover); }
  .chip--pin:focus-visible, .pins-line .btn:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; }
  /*
   * The rule editor is a stack of cards (.card-stack scrolls, .card draws): the title and the
   * boxes that say what the rule is about, then a card for each part, then Apply and Discard,
   * pinned to the bottom of the stack so they stay in reach however far it is scrolled.
   */
  .logic-editor { gap: var(--db-space-2); }
  .logic-editor > .card { padding: var(--db-space-3) var(--db-space-4); }
  .logic-editor > .pins-line { padding-block: var(--db-space-2); }
  /* A field focused under the pinned buttons scrolls clear of them. */
  .logic-editor { scroll-padding-block-end: 80px; }
  .editor-section { display: grid; gap: var(--db-space-3); align-content: start; }
  .editor-head > header { display: grid; gap: var(--db-space-1); }
  .sentence { margin: 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .head-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--db-space-3); }
  /* A group of choices is a fieldset: no frame of its own, the shared field layout and label. */
  fieldset.field { border: 0; margin: 0; padding: 0; }
  .field-pick { justify-self: start; min-block-size: 36px; }
  /* A Go to rule's order: "Tried 1st of 2 from this step" with Move up and Move down beside it. */
  .order-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-2); }
  .order-text { font-size: var(--db-text-sm); color: var(--db-ink-muted); margin-inline-end: auto; }
  .order-note { flex: 1 0 100%; margin: 0; }
  .run-pick { position: relative; }
  .run-btn { width: 100%; justify-content: space-between; min-block-size: 36px; font-size: var(--db-text-sm); }
  .formula-lead { display: flex; align-items: center; justify-content: space-between; gap: var(--db-space-2); }
  .formula-slot { display: grid; gap: var(--db-space-2); }
  .formula-slot .formula-fallback { display: grid; gap: var(--db-space-1); }
  .formula-slot .formula-textarea { min-block-size: 44px; padding: 8px 10px; font-family: var(--db-font); font-size: var(--db-text-md); line-height: 28px; }
  .formula-slot .formula-fallback .problem { margin: 0; font-size: var(--db-text-sm); }
  .formula-slot .formula-problems { display: none; }
  .problem-line { margin: 0; display: flex; align-items: flex-start; gap: var(--db-space-2); font-size: var(--db-text-sm); line-height: 1.4; }
  .problem-line .problem-mark { flex: none; margin-block-start: 1px; }
  .problem-line[data-severity="error"] { color: var(--db-danger); }
  .problem-line[data-severity="warning"] { color: var(--db-warn); }
  .problem-line[hidden] { display: none; }
  .editor-failed { margin: 0; }
  .try-one { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .try-one:empty { display: none; }
  .reads { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: var(--db-text-sm); color: var(--db-ink-muted); line-height: 26px; }
  .reads:empty::before { content: "…"; }
  /* The boxes are the shared ones; here they never outgrow their card, and a textarea reads in the code face. */
  select, input[type="text"], input[type="date"], textarea { max-width: 100%; }
  textarea { font-family: var(--db-font-mono); resize: vertical; width: 100%; }
  .choice { display: inline-flex; align-items: center; gap: var(--db-space-2); min-block-size: 24px; cursor: pointer; }
  .hidden-choice { gap: var(--db-space-1); }
  .try-host:empty { display: none; }
  .try-row { display: grid; gap: 6px; }
  .try { border-radius: var(--db-radius-lg); padding: var(--db-space-3); display: grid; gap: var(--db-space-2); margin: 0; background: var(--db-surface-sunken); }
  .try-boxes { display: flex; flex-wrap: wrap; gap: var(--db-space-2); }
  .try-boxes > .field, .try-boxes > .choice { flex: 1 1 140px; min-width: 0; }
  .try-flags { flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: var(--db-space-1) var(--db-space-3); }
  .try-result { margin: 0; display: flex; align-items: center; gap: var(--db-space-2); font-weight: 500; color: var(--db-ok, var(--db-ink)); font-size: var(--db-text-sm); }
  .try-result:empty { display: none; }
  .try-result .side { margin-inline-start: auto; font-weight: 400; }
  /* Apply and Discard are the stack's last card, pinned to its bottom edge at every width, as the inspector's footer is. */
  .editor-foot { position: sticky; bottom: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-2); padding: var(--db-space-3) var(--db-space-4); }
  .editor-foot .spacer { flex: 1; }
  /* Apply and Discard keep their words on one line and their width. */
  .editor-foot .btn { white-space: nowrap; flex: none; }
  .editor-foot .btn.primary { background: var(--db-selected); border-color: var(--db-selected); color: var(--db-selected-ink); }
  .editor-foot .btn.primary:hover:not(:disabled) { background: color-mix(in oklab, var(--db-selected) 84%, var(--db-surface)); border-color: var(--db-selected); }
  .dirty-flag { display: inline-flex; align-items: center; gap: var(--db-space-1); font-size: var(--db-text-sm); font-weight: 500; color: var(--db-warn); }
  .dirty-flag::before { content: ""; inline-size: 8px; block-size: 8px; border-radius: 50%; background: currentColor; }
  .dirty-flag[hidden] { display: none; }
  /* Under 900px of surface the editor folds over the list, and the filters become a row. */
  @container (max-width: 899px) {
    .logic, .logic[data-editing] { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
    .logic-filters { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    .filter-list { display: flex; overflow-x: auto; gap: 2px; }
    .filter { white-space: nowrap; }
    .new-rule-btn { width: auto; }
    .new-menu { inset-inline: auto 0; min-inline-size: 240px; }
    .logic-editor {
      position: absolute; inset-block: var(--db-gap, 12px); inset-inline-end: var(--db-gap, 12px);
      inline-size: min(var(--db-editor-max), calc(100% - 2 * var(--db-gap, 12px))); z-index: var(--db-z-drawer);
      /* Over the list the gaps between the cards are filled, so no row shows through them. */
      background: var(--db-backdrop); border-radius: var(--db-radius-lg); box-shadow: var(--db-shadow-overlay);
    }
    .logic { position: relative; }
  }
  @media (pointer: coarse) {
    .filter, .rule { min-block-size: 44px; }
  }
  /*
   * The phone tier: the shell sets data-phone. The editor rises as a tall sheet over
   * a scrim of the surface's own (the shell dims its bars), its Apply and Discard pinned.
   */
  :host([data-phone]) .logic-editor {
    position: absolute; inset: max(var(--db-space-2), 10%) 0 0 0; inline-size: auto; z-index: 30;
    gap: var(--db-space-2); border-radius: 22px 22px 0 0; background: var(--db-surface-sunken); box-shadow: var(--db-shadow-drawer);
    overscroll-behavior: contain;
  }
  :host([data-phone]) .logic-editor > .card { margin-inline: var(--db-space-2); box-shadow: none; }
  :host([data-phone]) .logic-editor > .editor-foot { margin-block-end: 0; padding-bottom: calc(var(--db-space-3) + env(safe-area-inset-bottom, 0px)); }
  :host([data-phone]) :is(select, input[type="text"], input[type="date"], textarea) { min-block-size: 44px; font-size: var(--db-text-lg); }
  :host([data-phone]) .btn { min-block-size: 44px; }
  :host([data-phone]) .choice { min-block-size: 44px; align-items: center; }
  .sheet-close-btn { display: none; }
  @container (max-width: 899px) { .sheet-close-btn { display: inline-flex; } }
  :host([data-phone]) .sheet-close-btn { display: inline-flex; }
  /* Narrow surfaces: the chips wrap in their own row and New rule takes the row under them. */
  @container (max-width: 599px) {
    .logic-filters { grid-template-columns: minmax(0, 1fr); }
    .filter-list { flex-wrap: wrap; overflow-x: visible; }
    .new-rule-btn { width: 100%; }
  }
  :host([data-phone]) .logic-filters { grid-template-columns: minmax(0, 1fr); }
  :host([data-phone]) .filter-list { flex-wrap: wrap; overflow-x: visible; }
  :host([data-phone]) .new-rule-btn { width: 100%; }
  :host([data-phone]) .logic { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); padding: var(--db-gap, 8px); position: relative; }
  :host([data-phone]) .head-row { grid-template-columns: minmax(0, 1fr); }
  :host([data-phone]) :is(.filter, .rule) { min-block-size: 44px; }

  @media (forced-colors: active) {
    .filter[aria-pressed="true"], .rule--selected { outline: 2px solid Highlight; }
    .flow-step--conditional { border-color: CanvasText; }
  }
`;
