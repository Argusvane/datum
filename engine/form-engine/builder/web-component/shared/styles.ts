/**
 * The builder's shared stylesheets: the rules every panel's shadow root starts from (printed by
 * builderTokens()), the options editor's and the toolbar's, the canvas panel's and the chrome
 * the canvas layers over the rendered form, and the outline's and the inspector's.
 */
import { FORMULA_EDITOR_STYLES } from "../../formula/formula-editor-styles.js";
import { studioLightValue, studioTokenDeclarations, studioTokenRules } from "./studio-tokens.js";
import { STUDIO_DARK_TOKENS } from "./studio-dark-theme.js";
import { GROWING_TEXT_STYLES } from "./growing-text.js";
import { CHOICE_HELP_STYLES } from "./choice-help-styles.js";
import { SETTING_PAIR_STYLES } from "./setting-pair-styles.js";
import { MODAL_BACKDROP_CLIP, MODAL_H, MODAL_INSET, MODAL_W } from "./modal-place.js";

/**
 * The box a docked panel draws itself in: the palette's, the outline's, the inspector's — and
 * the shell's own View panel, which is plain markup in the shell's shadow root rather than an
 * element of its own. Shared so the two roots cannot drift: a panel that did not
 * match the others would read as a hole in the column rather than a panel.
 */
export const PANEL_BOX_STYLES = `
    /* Studio: the drawer around a panel is the card (the shell draws it), so the panel draws no second frame. */
    .panel {
      position: relative;
      background: var(--db-surface);
      border: 0;
      border-radius: 0;
      padding: var(--db-space-3) var(--db-space-4);
      height: 100%;
      overflow: auto;
    }
    .panel-head {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; margin-bottom: 8px;
    }
    /* A panel of separate cards (its host data-floating, so the drawer draws none): it scrolls them, a pinned one held at its edge. */
    .panel.card-stack { height: auto; max-height: 100%; margin: 0 calc(-1 * var(--db-space-2)); padding: 0 var(--db-space-2) var(--db-space-2); background: none; overflow: auto; pointer-events: auto; }
    :where(.panel.card-stack .card) { padding: var(--db-space-3) var(--db-space-4); }
    .card-stack > .is-pinned { position: sticky; top: 0; bottom: 0; z-index: 1; }`;

/**
 * The rules every builder shadow root shares, printed by `builderTokens()` and by the shell
 * (which does not use `builderTokens()`), so the shell's own panels (View, Settings) draw
 * their buttons, fields and dropdowns as the docked panels do.
 *
 * Keyboard focus is a ring, never a colour change alone: 2px of --db-focus, 2px outside the
 * control, on every button, field and disclosure. It sits in `:where()` so it adds no
 * specificity: any surface's own one-class rule (an inset ring in a scrolling list, the
 * on-dark ring on the selection bar) wins without a fight.
 *
 * A dropdown is drawn by the builder, not the browser: left to itself Safari keeps its own
 * face, height and corners on a select whatever the rules beside this one say, so the same
 * box read three ways across browsers. The arrow is two gradients in the box's own ink, so
 * it follows the scheme and forced colours. Only the arrow and the room for it are set here;
 * each panel's own rule keeps the box's line, fill and size. Never the form on the canvas,
 * which is its theme's to draw.
 */
export const FOCUS_AND_SELECT_STYLES = `
    :where(button, input, select, textarea, summary, a[href]):focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; }
    select:not([multiple]):not([size]):not(.canvas-surface select) {
      -webkit-appearance: none; appearance: none;
      background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
      background-repeat: no-repeat; background-size: 5px 5px, 5px 5px;
      background-position: calc(100% - 17px) 50%, calc(100% - 12px) 50%;
      padding-inline-end: 32px; text-overflow: ellipsis;
    }
    select:not([multiple]):not([size]):not(.canvas-surface select):dir(rtl) { background-position: 12px 50%, 17px 50%; }
    /* Forced colours drop a drawn gradient, so the browser's own arrow comes back. */
    @media (forced-colors: active) {
      select:not([multiple]):not([size]):not(.canvas-surface select) { -webkit-appearance: auto; appearance: auto; background-image: none; }
    }`;

/*
 * The shared patterns: one definition of each look the workspaces, panels and drawers draw, so a
 * surface uses the class instead of writing its own copy. builderTokens() prints all of them; the
 * shell prints the class patterns and the tooltips for its own panels and the modes' overlays.
 *
 *   Pattern              Classes and hooks                                  Constant
 *   checkbox, radio      input[type=checkbox|radio]: 24px, the strong fill  SHARED_CONTROL_STYLES
 *   text box             input (text-like), select, textarea                SHARED_CONTROL_STYLES
 *   field label          .field > .field-label, .field > label              SHARED_CONTROL_STYLES
 *   segmented control    .seg track; .seg-btn or .seg > button segments     SHARED_PATTERN_STYLES
 *   tool switched on     .tool-toggle, aria-pressed|expanded=true, .btn     CONFIRM_STYLES
 *   empty state          .empty-state; .empty-state.is-page                 SHARED_PATTERN_STYLES
 *   card headings        .card-title (h2), .card-heading (h3), .card-lead   SHARED_PATTERN_STYLES
 *   links                .link-btn (go somewhere), .row-link (row's name)   SHARED_PATTERN_STYLES
 *   notice               .note, data-tone="info|warning|error"              SHARED_PATTERN_STYLES
 *   inline confirmation  .note.confirm[data-tone=warning] > .confirm-actions SHARED_PATTERN_STYLES
 *   menu                 .menu, .menu-item, .menu-item.danger               SHARED_PATTERN_STYLES
 *   chips                .ref-chip (a field reference), .try-chip           SHARED_PATTERN_STYLES
 *   cards                .card, .card-stack (a scrolling column of cards)   SHARED_PATTERN_STYLES
 *   tooltip              data-tip="words", data-tip-side="top|start|end"    TIP_STYLES
 *   editor column        var(--db-editor-min) to var(--db-editor-max)       studio-tokens.ts
 *
 * Pressed has two meanings. The strong --db-selected fill is the current choice among several:
 * a tab, a segment, a filter, a .btn with aria-pressed. The pale accent (--db-accent-soft under
 * --db-accent-text) is a tool that is switched on: .tool-toggle, and the canvas bar's toggles.
 *
 * Every rule is one class (with a child, a variant or a state at most) or sits in :where(), so a
 * surface's own rule for the same class still wins and markup without the class is untouched.
 * The element rules (the boxes, the tick boxes) are :where() alone and only reach the builder's
 * own roots: the form on the canvas is drawn in the renderer's shadow root, out of their reach.
 */

/** The tick boxes, the text boxes and a field's label: 13px labels, 14px boxes. */
export const SHARED_CONTROL_STYLES = `
    :where(input[type="checkbox"], input[type="radio"]) {
      inline-size: 24px; block-size: 24px; flex: none; margin: 0; accent-color: var(--db-selected); cursor: pointer;
    }
    :where(input[type="checkbox"], input[type="radio"]):disabled { cursor: default; }
    :where(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"]), select, textarea) {
      min-block-size: var(--db-control-h); padding: 0 var(--db-space-3);
      border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
      background-color: var(--db-surface); color: var(--db-ink); font-family: inherit; font-size: var(--db-text-base);
    }
    /* A textarea is as tall as its rows, and its text starts clear of the line. */
    :where(textarea) { min-block-size: 0; padding: var(--db-space-2) var(--db-space-3); }
    :where(.field) { display: grid; gap: var(--db-space-1); min-width: 0; }
    :where(.field) > :where(.field-label, label):where(:not(.choice)) { font-size: var(--db-text-md); font-weight: 500; color: var(--db-ink); }`;

/**
 * The class patterns (see the table above). Notices: info has no line or wash token of its own,
 * so it is the sunken well under the divider line; warning and error are their tone's pair. A
 * .card-stack is the scroller and its cards keep their height; their shadows are clipped at its
 * edges, so a stack that needs them whole leaves itself padding.
 */
export const SHARED_PATTERN_STYLES = `
    .seg {
      display: inline-flex; flex-wrap: wrap; gap: var(--db-space-half); padding: var(--db-space-half);
      border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill);
    }
    .seg-btn, .seg > button {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--db-space-1);
      min-block-size: 32px; padding: 0 var(--db-space-3); border: 0; border-radius: var(--db-radius-pill);
      background: transparent; color: var(--db-ink-muted); font: inherit; font-size: var(--db-text-sm); font-weight: 500; cursor: pointer;
      transition: background-color var(--db-motion-fast) var(--db-ease), color var(--db-motion-fast) var(--db-ease);
    }
    .seg-btn:hover, .seg > button:hover { background: var(--db-surface-hover); color: var(--db-ink); }
    :is(.seg-btn, .seg > button):is([aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]) { background: var(--db-selected); color: var(--db-selected-ink); }
    :is(.seg-btn, .seg > button):disabled { opacity: .45; cursor: default; }
    :where(.empty-state) { display: grid; justify-items: start; gap: var(--db-space-2); padding: var(--db-space-6) var(--db-space-4); }
    :where(.empty-state) > :where(h2, h3) { margin: 0; font-size: var(--db-text-lg); font-weight: 600; }
    :where(.empty-state) > :where(p) { margin: 0; font-size: var(--db-text-md); color: var(--db-ink-muted); }
    /* No document yet: a card of its own in the middle of the room. */
    .empty-state.is-page {
      max-inline-size: 560px; margin: var(--db-space-8) auto; gap: var(--db-space-3); padding: var(--db-space-5) var(--db-space-6);
      border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-xl); background: var(--db-surface); box-shadow: var(--db-shadow-card);
    }
    .empty-state.is-page > :is(h2, h3) { font-size: var(--db-text-xl); line-height: 1.2; }
    :host([data-phone]) .empty-state.is-page { margin-inline: var(--db-space-3); padding: var(--db-space-4); }
    :where(.card-title, .card-heading, .card-lead) { margin: 0; }
    :where(.card-title) { font-size: var(--db-text-lg); font-weight: 600; }
    :where(.card-heading) { font-size: var(--db-text-md); font-weight: 600; }
    :where(.card-lead) { font-size: var(--db-text-sm); color: var(--db-ink-muted); }
    :where(.link-btn, .row-link) {
      padding: 0; border: 0; background: none; font: inherit; text-align: start; cursor: pointer;
      text-decoration: underline; text-underline-offset: 3px;
    }
    :where(.link-btn) { color: var(--db-accent-text); }
    :where(.row-link) { color: var(--db-ink); font-weight: 500; text-decoration-color: var(--db-line-input); }
    :where(.note) {
      margin: 0; padding: var(--db-space-2) var(--db-space-3); border: var(--db-border-w) solid var(--db-line-divider);
      border-radius: var(--db-radius-md); background: var(--db-surface-sunken); font-size: var(--db-text-sm);
    }
    :where(.note[data-tone="warning"]) { border-color: var(--db-warn-line); background: var(--db-warn-soft); }
    :where(.note[data-tone="error"]) { border-color: var(--db-danger-line); background: var(--db-danger-soft); }
    :where(.note.confirm) { display: grid; gap: var(--db-space-2); }
    :where(.note.confirm) > p { margin: 0; }
    :where(.confirm-actions) { display: flex; flex-wrap: wrap; gap: var(--db-space-2); }
    :where(.menu) {
      z-index: var(--db-z-popover); display: flex; flex-direction: column; gap: var(--db-space-half); min-inline-size: 160px;
      padding: var(--db-space-1); background: var(--db-surface); color: var(--db-ink);
      border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg); box-shadow: var(--db-shadow-overlay);
    }
    :where(.menu)[hidden] { display: none; }
    :where(.menu-item) {
      display: flex; align-items: center; gap: var(--db-space-2); inline-size: 100%; min-block-size: 36px; padding: 0 var(--db-space-3);
      border: 0; border-radius: var(--db-radius-sm); background: transparent; color: var(--db-ink);
      font: inherit; font-size: var(--db-text-md); text-align: start; cursor: pointer;
    }
    :where(.menu-item):is(:hover, :focus-visible) { background: var(--db-surface-hover); }
    :where(.menu-item):focus-visible { outline: 2px solid var(--db-focus); outline-offset: -2px; }
    :where(.menu-item.danger) { color: var(--db-danger); }
    :where(.menu-item.danger):hover { background: var(--db-danger-soft); }
    :where(.menu-item):is(:disabled, [aria-disabled="true"]) { opacity: .45; background: transparent; cursor: default; }
    :where(.ref-chip, .try-chip) { display: inline-flex; align-items: center; min-block-size: 24px; padding: 0 var(--db-space-2); font-size: var(--db-text-sm); }
    :where(.ref-chip) { border-radius: var(--db-radius-xs); background: var(--db-accent-soft); color: var(--db-accent-text); font-weight: 500; }
    :where(.try-chip) {
      border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill);
      background: var(--db-surface); color: var(--db-ink); font-family: var(--db-font-mono); cursor: pointer;
    }
    :where(.try-chip):hover { background: var(--db-surface-hover); }
    :where(.card) { background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-xl); box-shadow: var(--db-shadow-card); }
    :where(.card-stack) { display: flex; flex-direction: column; gap: var(--db-space-3); min-height: 0; overflow: auto; }
    :where(.card-stack) > * { flex: none; min-width: 0; }
    @media (pointer: coarse) {
      .seg-btn, .seg > button { min-block-size: 44px; }
      :where(.menu-item) { min-block-size: 44px; }
    }
    @media (forced-colors: active) {
      :is(.seg-btn, .seg > button):is([aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]):not(:focus-visible) { outline: 2px solid Highlight; outline-offset: -4px; }
      :where(.menu-item):is(:disabled, [aria-disabled="true"]) { color: GrayText; opacity: 1; }
    }`;

/**
 * Tooltips for an icon-only button, in any root: drawn, not the browser's title, so they show
 * on keyboard focus as well as on hover, within a moment rather than a second. data-tip holds
 * the words, which repeat the button's aria-label for the eye and add nothing to what is read.
 * Below the button by default; data-tip-side="top", "start" or "end" puts it there. The tip is
 * the button's ::after, so an ancestor that clips (overflow hidden or a scroller) clips it too,
 * and it stacks only within the button's own stacking context: a pill or a drawer that clips
 * puts its tips on the side with room. A touch pointer has no hover, so there the tip shows on
 * keyboard focus alone.
 */
export const TIP_STYLES = `
    :where([data-tip]) { position: relative; }
    :where([data-tip])::after {
      content: attr(data-tip); position: absolute; top: calc(100% + 10px); left: 50%; z-index: 1; transform: translateX(-50%);
      padding: var(--db-space-1) var(--db-space-2); border-radius: var(--db-radius-sm);
      background: var(--db-ink); color: var(--db-surface); box-shadow: var(--db-shadow-pill);
      font-family: var(--db-font); font-size: var(--db-text-xs); font-weight: 500; line-height: 1.3; white-space: nowrap;
      pointer-events: none; opacity: 0; transition: opacity var(--db-motion-fast) var(--db-ease);
    }
    :where([data-tip-side="top"])::after { top: auto; bottom: calc(100% + 10px); }
    :where([data-tip-side="start"], [data-tip-side="end"])::after { top: 50%; left: auto; transform: translateY(-50%); }
    :where([data-tip-side="start"])::after { inset-inline-end: calc(100% + 10px); }
    :where([data-tip-side="end"])::after { inset-inline-start: calc(100% + 10px); }
    @media (hover: hover) { :where([data-tip]):hover::after { opacity: 1; transition-delay: 250ms; } }
    :where([data-tip]):focus-visible::after { opacity: 1; transition-delay: 0ms; }
    @media (forced-colors: active) {
      :where([data-tip])::after { border: 1px solid CanvasText; background: Canvas; color: CanvasText; }
    }`;

/**
 * Icon buttons: round and borderless, the hover a fill; 32px, past WCAG 2.5.8's 24. Printed in
 * every panel and in the shell, for the modes' overlays there (the PDF preview's head).
 */
export const ICON_BUTTON_STYLES = `
    .icon-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--db-space-1);
      min-inline-size: 32px; min-block-size: 32px; padding: 0 var(--db-space-2);
      border: 0; border-radius: var(--db-radius-pill); background: transparent; color: var(--db-ink-muted);
      font: inherit; font-size: var(--db-text-sm); font-weight: 500; cursor: pointer;
      transition: background-color var(--db-motion-fast) var(--db-ease), color var(--db-motion-fast) var(--db-ease);
    }
    @media (pointer: coarse) { .icon-btn { min-inline-size: 44px; min-block-size: 44px; } }
    .icon-btn:hover:not(:disabled) { background: var(--db-surface-hover); color: var(--db-ink); }
    /* Nothing to undo, nothing to redo: the button stays where it is, faded rather than gone. */
    .icon-btn:disabled { opacity: .4; cursor: default; }
    .icon-btn svg { width: var(--db-icon-size); height: var(--db-icon-size); }`;

/** Shared design tokens + base rules for every builder panel's shadow root. */
export function builderTokens(): string {
  return `
    :host {
      display: block;
      /*
       * The studio tokens (studio-tokens.ts): one list printed here and in the shell, so the
       * panels and the shell can no longer drift apart. The values and their contrast floors are
       * explained there.
       */
${studioTokenDeclarations()}
      color: var(--db-ink);
      font-family: var(--db-font);
    }
${studioTokenRules()}
    * { box-sizing: border-box; }
${PANEL_BOX_STYLES}
${FOCUS_AND_SELECT_STYLES}
${SHARED_CONTROL_STYLES}
${ICON_BUTTON_STYLES}
    /* A glyph slot is never the hit target — the click belongs to the control around it. */
    .glyph { display: inline-flex; align-items: center; pointer-events: none; }
    .empty { color: var(--db-ink-muted); margin: 0; font-size: var(--db-text-md); }
    .drop-error { color: var(--db-danger); margin: 0 0 var(--db-space-2); }
    ${CONFIRM_STYLES}
${SHARED_PATTERN_STYLES}
${TIP_STYLES}
  `;
}

/**
 * The panel's prompts — a delete, which takes a whole subtree with it from a control on hover
 * chrome a pointer can reach by accident, and leaving a component with unsaved edits — ask
 * first, and ask in a way nothing else can be clicked past: each is a `<dialog>` the panel
 * opens with `showModal()`, so the browser's top layer puts it above every stacking context
 * on the page and everything outside it — the canvas, the palette, the host's own chrome — is
 * inert until it is answered. It is drawn over the builder's own box, and only that box is
 * dimmed (modal-place.ts): a builder embedded in a page keeps its prompts to itself. Not `window.confirm`, which is blocking, unstyleable and
 * unavailable in a non-browser DOM the panels are also expected to run under. Exported for a
 * mode that draws the same prompt over its own surface (the PDF designer's template mapping).
 */
export const CONFIRM_STYLES = `
  dialog.db-confirm {
    /* Over the builder's own box, not the window (modal-place.ts): the insets and the size are the shell's. */
    position: fixed; inset: ${MODAL_INSET}; margin: auto; height: fit-content;
    width: min(360px, calc(${MODAL_W} - 32px)); max-height: calc(${MODAL_H} - 32px);
    background: var(--db-surface); color: var(--db-ink); border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-lg); padding: var(--db-space-5); box-shadow: var(--db-shadow-overlay);
    font-family: var(--db-font); font-size: var(--db-text-md); line-height: 1.4;
  }
  /* The backdrop is no descendant of the dialog, so the token carries a fallback for engines
     that do not let ::backdrop see custom properties (the studio scrim's own value). */
  dialog.db-confirm::backdrop { background: var(--db-scrim, rgba(22, 23, 26, .42)); ${MODAL_BACKDROP_CLIP} }
  .db-confirm h4 { margin: 0 0 var(--db-space-2); font-size: var(--db-text-lg); font-weight: 600; line-height: 1.2; }
  .db-confirm p { margin: 0 0 var(--db-space-4); font-size: var(--db-text-md); color: var(--db-ink-muted); }
  .db-confirm p.db-confirm-note { color: var(--db-danger); }
  .db-confirm ul.db-confirm-problems { margin: calc(-1 * var(--db-space-2)) 0 var(--db-space-4); padding-inline-start: var(--db-space-5); font-size: var(--db-text-md); color: var(--db-danger); }
  .db-confirm-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--db-space-2); }
  .db-confirm code { font-family: var(--db-font-mono); }
  /* What else names the component a delete removes: the list, then the box that takes them along. */
  .db-confirm p.db-confirm-dependents-head { margin-block-end: var(--db-space-1); color: var(--db-ink); }
  .db-confirm ul.db-confirm-dependents { margin: 0 0 var(--db-space-3); padding-inline-start: var(--db-space-5); font-size: var(--db-text-md); color: var(--db-ink-muted); }
  .db-confirm label.db-confirm-also { display: flex; align-items: center; gap: var(--db-space-2); font-size: var(--db-text-md); color: var(--db-ink); }
  .db-confirm p.db-confirm-keep { margin: var(--db-space-1) 0 var(--db-space-4); font-size: var(--db-text-sm); }
  /*
   * Buttons are pills: white with an input-weight line, the accent fill for a primary, the
   * strong --db-selected fill for the commit that closes a panel or a dialog (the studio's
   * Apply), and danger as red words on white with a red line.
   */
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: var(--db-space-2);
    min-block-size: 36px; padding: 0 var(--db-space-4);
    border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-pill);
    background: var(--db-surface); color: var(--db-ink);
    font: inherit; font-size: var(--db-text-md); font-weight: 500; line-height: 1.2; cursor: pointer;
    transition: background-color var(--db-motion-fast) var(--db-ease), border-color var(--db-motion-fast) var(--db-ease);
  }
  .btn:hover:not(:disabled) { background: var(--db-surface-hover); }
  .btn:disabled { opacity: .45; cursor: default; }
  /* The smaller button every surface shares (a row's action, a card's footer); a touch pointer gets the full target back. */
  .btn.small { min-block-size: 32px; padding: 0 var(--db-space-3); font-size: var(--db-text-sm); }
  .btn.primary { background: var(--db-accent); border-color: var(--db-accent); color: var(--db-accent-ink); }
  .btn.primary:hover:not(:disabled) { background: var(--db-accent-hover); border-color: var(--db-accent-hover); }
  .btn.danger { background: var(--db-surface); border-color: var(--db-danger-line); color: var(--db-danger); }
  .btn.danger:hover:not(:disabled) { background: var(--db-danger-soft); }
  .btn[aria-pressed="true"], .btn[aria-pressed="true"]:hover:not(:disabled) { background: var(--db-selected); border-color: var(--db-selected); color: var(--db-selected-ink); }
  /* A tool switched on (Show hidden, Record) is the pale accent, not the strong fill of a current choice: after the rule above, which it overrides at equal weight. */
  .tool-toggle:is([aria-pressed="true"], [aria-expanded="true"]), .tool-toggle:is([aria-pressed="true"], [aria-expanded="true"]):hover:not(:disabled) { background: var(--db-accent-soft); border-color: var(--db-accent); color: var(--db-accent-text); }
  .db-confirm-actions .btn.primary { background: var(--db-selected); border-color: var(--db-selected); color: var(--db-selected-ink); }
  .db-confirm-actions .btn.primary:hover:not(:disabled) { background: color-mix(in oklab, var(--db-selected) 84%, var(--db-surface)); }
  @media (pointer: coarse) { .btn.small { min-block-size: 44px; } }
  @media (forced-colors: active) {
    .btn:disabled, .icon-btn:disabled { color: GrayText; border-color: GrayText; opacity: 1; }
    .tool-toggle:is([aria-pressed="true"], [aria-expanded="true"]):not(:focus-visible) { outline: 2px solid Highlight; outline-offset: -2px; }
  }
`;

/** The options editor's own rules, on top of `CONFIRM_STYLES` (the `.db-confirm` base and `.btn`). */
export const OPTIONS_EDITOR_STYLES = `
  dialog.db-options-editor {
    /* fit-content, not auto: a fixed box with inset: 0 and an auto height fills the viewport. */
    width: min(760px, calc(${MODAL_W} - 32px)); height: fit-content; max-height: calc(${MODAL_H} - 32px);
    flex-direction: column; gap: var(--db-space-3);
    /* Native resize from the corner; the dialog's own box clips, and the table scrolls. */
    resize: both; overflow: hidden;
  }
  dialog.db-options-editor[open] { display: flex; }
  dialog.db-options-editor.maximized {
    inset: ${MODAL_INSET} !important; margin: 0 !important;
    width: ${MODAL_W} !important; height: ${MODAL_H} !important; max-width: none; max-height: none;
    border-radius: 0; resize: none;
  }
  .db-options-head { display: flex; align-items: center; gap: var(--db-space-1); cursor: move; user-select: none; }
  .db-options-head h4 { margin: 0; flex: 1; font-size: var(--db-text-lg); font-weight: 600; line-height: 1.2; }
  .db-options-head .icon-btn { cursor: pointer; font-size: var(--db-text-lg); }
  .db-confirm p.db-options-hint { margin: 0; }
  .db-options-tools { display: flex; flex-wrap: wrap; gap: var(--db-space-2); }
  .db-options-scroll {
    flex: 1; min-height: 120px; overflow: auto;
    border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-md); background: var(--db-surface);
  }
  .db-options-table { width: 100%; border-collapse: collapse; font-size: var(--db-text-sm); }
  .db-options-table th, .db-options-table td {
    padding: var(--db-space-1) var(--db-space-2); border-bottom: var(--db-border-w) solid var(--db-line-divider); text-align: start; vertical-align: middle;
  }
  .db-options-table th {
    position: sticky; top: 0; z-index: 1; background: var(--db-surface-sunken);
    font-weight: 600; color: var(--db-ink-muted); white-space: nowrap;
  }
  .db-options-table th code, .db-options-hint code { font-family: var(--db-font-mono); font-size: var(--db-text-xs); }
  .db-options-table input, .db-options-add input {
    width: 100%; min-width: 90px; min-block-size: 32px; box-sizing: border-box;
    border: var(--db-border-w) solid var(--db-line-input); background: var(--db-surface); color: var(--db-ink);
    border-radius: var(--db-radius-sm); padding: var(--db-space-1) var(--db-space-2); font: inherit; font-size: var(--db-text-sm);
  }
  .db-options-add input { min-block-size: 36px; border-radius: var(--db-radius-md); padding: 0 var(--db-space-3); font-size: var(--db-text-md); }
  .db-options-table input::placeholder, .db-options-add input::placeholder { color: var(--db-ink-subtle); }
  .db-options-actions { white-space: nowrap; text-align: end; }
  .db-options-actions .btn { min-block-size: 28px; min-inline-size: 28px; padding: 0 var(--db-space-2); margin-inline-start: var(--db-space-half); }
  .db-options-empty { color: var(--db-ink-muted); text-align: center; padding: var(--db-space-4) var(--db-space-2); }
  /* The suggestion chips: the keys worth adding, grouped, the ones that matter here in front. */
  .db-options-suggest { display: grid; gap: var(--db-space-2); font-size: var(--db-text-sm); }
  .db-options-suggest__group { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-1); }
  .db-options-suggest__title, .db-options-suggest__more > summary { color: var(--db-ink-muted); }
  .db-options-suggest__more > summary { cursor: pointer; user-select: none; }
  .db-options-suggest__more[open] > summary { margin-bottom: var(--db-space-2); }
  .db-options-suggest__none { color: var(--db-ink-muted); font-style: italic; }
  .db-options-chip {
    display: inline-flex; align-items: center; min-block-size: 28px;
    font: inherit; font-size: var(--db-text-sm); font-family: var(--db-font-mono);
    padding: 0 var(--db-space-3); border-radius: var(--db-radius-pill); cursor: pointer;
    border: var(--db-border-w) solid var(--db-line-input); background: var(--db-surface); color: var(--db-ink);
  }
  .db-options-chip:hover:not([disabled]) { background: var(--db-surface-hover); }
  .db-options-chip[disabled] { opacity: 0.55; cursor: default; }
  .db-options-add { display: flex; gap: var(--db-space-2); }
  .db-options-add input { flex: 1; }
  .db-confirm p.db-options-error { margin: 0; color: var(--db-danger); }
  /* The inspector's own row: a count and the button that opens the editor. */
  .options-row .options-summary { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: var(--db-space-2); font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* What a list holds, on one line: its end gives way to an ellipsis, never the "+N" after the names. */
  .list-summary { position: relative; min-width: 0; max-width: 100%; }
  .list-summary-line { display: flex; gap: .3em; white-space: nowrap; }
  .list-summary-names { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .list-summary-more { flex: none; }
  .options-note { margin: calc(-1 * var(--db-space-2)) 0 var(--db-space-3); font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  .options-note code { font-family: var(--db-font-mono); }
  /* A value map: one row per answer, the answer beside the select that says what is written for it. */
  .property-listing { display: grid; gap: var(--db-space-2); }
  .property-listing-line { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  .property-listing-groups, .property-listing-groups ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--db-space-1); }
  .property-listing-groups { gap: var(--db-space-3); }
  .property-listing-heading { font-weight: 600; font-size: var(--db-text-sm); }
  .property-listing-groups ul li { font-size: var(--db-text-sm); padding-inline-start: var(--db-space-3); }
  .value-map-rows { list-style: none; margin: 0 0 var(--db-space-2); padding: 0; display: grid; gap: var(--db-space-2); }
  .value-map-rows li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: var(--db-space-2); font-size: var(--db-text-sm); }
  .value-map-rows code { font-family: var(--db-font-mono); color: var(--db-ink-muted); }
  /* The messages editor: a meaning column beside the code, so it takes the catalog's width. */
  dialog.db-options-editor[data-options-kind="messages"] { width: min(960px, calc(${MODAL_W} - 32px)); }
  /* The larger text editor: the same window around one box, which takes what the title, the help and the buttons leave. */
  dialog.db-text-editor { height: min(480px, calc(${MODAL_H} - 32px)); overflow: auto; }
  .db-text-editor > textarea {
    flex: 1; min-block-size: 96px; inline-size: 100%; resize: none;
    padding: var(--db-space-3); border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
    background: var(--db-surface); color: var(--db-ink); font: inherit; font-size: var(--db-text-base); line-height: 1.5;
    white-space: pre-wrap; overflow-wrap: break-word; tab-size: 2;
  }
  .db-text-editor > textarea.is-code { font-family: var(--db-font-mono); font-size: var(--db-text-sm); }
  .db-options-meaning { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--db-ink-muted); font-size: var(--db-text-xs); }
  /* The options editor's rows: the name is a row header, not a sticky column header. */
  .db-options-table th[scope="row"] {
    position: static; z-index: auto; background: transparent;
    color: var(--db-ink); font-weight: 500; white-space: nowrap;
  }
  /* Short windows: the tools tighten and the grid keeps room to show rows, scrolling inside while the head and tools stay put. */
  @media (max-height: 700px) {
    .db-options-tools { gap: var(--db-space-1); }
    .db-options-tools .btn { min-block-size: 28px; padding-inline: var(--db-space-2); }
    .db-options-scroll { min-height: 180px; }
    .db-options-add input { min-inline-size: 0; }
  }
`;

export const TOOLBAR_STYLES = `
  /* Two cards: the filter's, pinned while the listing's scrolls beneath it, so the box never scrolls out of reach. */
  .palette-list { display: grid; gap: var(--db-space-2); align-content: start; }
  .palette-item svg { width: var(--db-icon-size); height: var(--db-icon-size); }
  /* A component is a row in a list: no box until hovered, its glyph on an accent-soft tile. */
  .palette-item {
    width: 100%; min-block-size: 40px; display: flex; align-items: center; gap: var(--db-space-3); text-align: start;
    border: 0; color: var(--db-ink);
    border-radius: var(--db-radius-sm); background: transparent; padding: var(--db-space-1) var(--db-space-2); cursor: grab;
    font: inherit; font-size: var(--db-text-md); font-weight: 500;
    transition: background-color var(--db-motion-fast) var(--db-ease);
  }
  .palette-item:hover { background: var(--db-surface-hover); }
  .palette-item:active { cursor: grabbing; }
  /*
   * The glyph must never be the event target: click-to-add and dragstart both read the
   * button's own dataset, and an SVG child would otherwise retarget them.
   */
  .palette-icon {
    flex: none; pointer-events: none; display: inline-flex; align-items: center; justify-content: center;
    inline-size: 28px; block-size: 28px; border-radius: var(--db-radius-sm);
    background: var(--db-accent-soft); color: var(--db-accent-text);
  }
  .palette-icon--text { font-size: var(--db-text-base); line-height: 1; }
  .palette-label { pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The filter heads the column on its own: the shell's activity strip opens and closes the panel. */
  .panel-head--bare { justify-content: flex-start; margin: 0; gap: var(--db-space-2); }
  /* The box is the shared one (SHARED_CONTROL_STYLES). */
  .palette-filter { flex: 1 1 auto; min-width: 0; }
  .palette-filter::placeholder { color: var(--db-ink-subtle); }
  /*
   * Groups collapse the same way the properties panel's sections do: a palette of dozens of
   * components is a directory, and a directory needs headings that fold. Open by default —
   * the headings organise, they must not hide. A plain heading row, a divider between groups,
   * no box around them.
   */
  .palette-group + .palette-group { border-top: var(--db-border-w) solid var(--db-line-divider); padding-top: var(--db-space-2); }
  .palette-group > summary {
    cursor: pointer; list-style: none; min-block-size: 32px; padding: 0 var(--db-space-2); display: flex; align-items: center;
    gap: var(--db-space-2); border-radius: var(--db-radius-sm);
    font-size: var(--db-text-sm); font-weight: 600; letter-spacing: .02em; color: var(--db-ink-muted);
  }
  .palette-group > summary:hover { background: var(--db-surface-hover); color: var(--db-ink); }
  .palette-group > summary::-webkit-details-marker { display: none; }
  /* A drawn chevron, not a text glyph: crisp in any face, and nothing added to the name. */
  .palette-group > summary::before { content: ""; display: inline-block; flex: none; width: 6px; height: 6px; margin-inline: 2px 4px; border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--db-motion-fast) var(--db-ease); }
  .palette-group[open] > summary::before { transform: rotate(45deg); }
  .palette-count {
    margin-inline-start: auto; border-radius: var(--db-radius-pill); background: var(--db-surface-sunken); color: var(--db-ink-muted);
    padding: 0 var(--db-space-2); font-size: var(--db-text-xs); font-weight: 500; letter-spacing: 0; line-height: 1.6;
  }
  .palette-group-body { display: grid; gap: var(--db-space-half); padding: var(--db-space-1) 0 var(--db-space-2); }
`;

// --- canvas ---------------------------------------------------------------

export const CANVAS_PANEL_STYLES = `
  /*
   * The canvas is a page; the form is a sheet on it.
   *
   * A form is never the width of the window it is filled in on — it is a column on a page —
   * so authoring it edge-to-edge across the canvas misrepresents it. The panel supplies the
   * backdrop and .canvas-surface the sheet: bounded, centred, with the page showing on both
   * sides, the way a notebook shows a cell.
   *
   * The sheet's width is the form's own: --db-sheet-w by default, overridden inline by the
   * bar's Width control, so choosing a device width narrows the sheet rather than the window —
   * or by the tree, when the host's BuilderControllerOptions.sheetWidth gives it the say (the
   * PDF designer's page); the canvas marks the sheet data-sheet-fixed then, see below.
   */
  /*
   * A window onto the builder's backdrop, not a boxed panel: the page the sheet sits on is
   * the shell's own dotted backdrop, so the canvas draws no frame or fill of its own — a
   * border here reads as a stray seam beside the form.
   *
   * The column fills the box the shell gives it (a flex item as tall as the shell's
   * row) and the page inside it is the scroll region, both ways. Scrolling *inside* the pane
   * is what puts the horizontal scrollbar at the bottom of the canvas where it can be seen.
   */
  .panel--canvas {
    background: transparent; border: 0; border-radius: 0; padding: 0;
    display: flex; flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  /*
   * The page scrolls both ways. Auto margins center the sheet while it fits and collapse to
   * zero once it overflows — the sheet is then laid out from the scroller's start, which is
   * what keeps every part of it reachable by scrolling (unsafe flex centering was tried and
   * puts the left overflow beyond scrollLeft 0). The canvas re-centers scrollLeft from
   * script whenever the width changes, so an over-wide sheet still *looks* centered and a
   * drag still grows both edges symmetrically.
   *
   * --db-canvas-gap is the headroom above the sheet, inside the scroll region, so a host can
   * rest the sheet at the same y as another surface's (the web host aligns it with its
   * renderer stage) without adding page height.
   */
  .canvas-page {
    padding: var(--db-canvas-gap, var(--db-space-6)) var(--db-space-4) var(--db-space-10);
    flex: 1; min-height: 0;
    overflow: auto;
    /* Always-visible scrollbars: an overlay scrollbar hides until touched, and a sheet
       wider than the pane then looks cut off rather than scrollable. */
    scrollbar-width: thin;
    scrollbar-color: var(--db-line-card) transparent;
  }
  /*
   * The sheet keeps clear of the open side drawer when the canvas has the room.
   * --db-side-w is how far the drawer reaches over the canvas's start edge (nothing while it is
   * folded), at whatever width it opened or was dragged to; the sheet's start edge must sit a gap
   * past it (--page-clear, zero while folded). --page-sheet is the sheet as drawn, which the
   * canvas writes: a device, dragged or fixed width or the default, times the zoom. The page's
   * start padding grows only by what centring between it and the end padding (--page-end: Try
   * it's room, when shown) leaves short: a sheet already clear does not move, one that would be
   * covered moves just clear, and one too wide for the room left starts clear of the drawer, a
   * default sheet narrowing to the room and a set width keeping its size for the page to scroll.
   * When the room left would be under 480px, the least a form sheet is useful at, the padding
   * stays as it was and the drawer lies over the sheet. Pure arithmetic (the 1000 multipliers
   * turn a sign into all or nothing). A mode's own surface lays itself out and keeps the plain
   * padding.
   */
  /*
   * The end edge keeps clear of the inspector the same way: --db-props-w is how far it reaches
   * (nothing while it is folded or has nothing to show), and --page-end is the end padding the
   * start padding above centres against. With under 480px left beside the inspector the padding
   * stays plain and the inspector lies over the sheet. Try it sets --page-end itself.
   *
   * Both are worked out on the pane, not the page, so the row along the sheet's top edge
   * (.canvas-bar-zone) can take the same two edges and sit centred over the sheet. A percentage
   * in them is the pane's width either way: the page's padding and the zone's left and right
   * both measure against it.
   */
  .panel--canvas {
    --page-props: min(calc(var(--db-props-w, 0px) * 1000), calc(var(--db-props-w, 0px) + 2 * var(--db-gap, 12px)));
    --page-end: max(var(--db-space-4), min(var(--page-props), calc((100% - var(--page-props) - 480px) * 1000)));
    --page-clear: min(calc(var(--db-side-w, 0px) * 1000), calc(var(--db-side-w, 0px) + 2 * var(--db-gap, 12px)));
    --page-start: max(var(--db-space-4), min(
      clamp(var(--db-space-4), calc(2 * var(--page-clear) + var(--page-sheet, var(--db-sheet-w, 860px)) + var(--page-end) - 100%), var(--page-clear)),
      calc((100% - var(--page-clear) - var(--page-end) - 480px) * 1000)));
  }
  .canvas-page:not([data-surface]) { padding-left: var(--page-start); padding-right: var(--page-end); }
  /*
   * In Chromium and WebKit a non-auto scrollbar-width/color displaces the ::-webkit-scrollbar
   * styling below, and a "thin" bar on macOS is still an overlay one that hides until touched
   * — defeating the always-visible intent. Resetting to auto where the webkit pseudos exist
   * re-enables the custom bars, which are painted persistently and hold layout space. Firefox
   * fails the selector test and keeps the thin styling above.
   */
  @supports selector(::-webkit-scrollbar) {
    .canvas-page { scrollbar-width: auto; scrollbar-color: auto; }
  }
  /*
   * The hand (a pan): empty canvas around the sheet says it can be grabbed; while a pan is in
   * flight the whole page says so, and nothing under it is selected as text.
   */
  .canvas-page:not([data-surface]) { cursor: grab; }
  .canvas-page:not([data-surface]) > .canvas-surface { cursor: auto; }
  .canvas-page[data-panning], .canvas-page[data-panning] * { cursor: grabbing; user-select: none; }
  .canvas-page::-webkit-scrollbar { width: 10px; height: 10px; }
  .canvas-page::-webkit-scrollbar-thumb { background: var(--db-line-card); border-radius: var(--db-radius-pill); }
  .canvas-page::-webkit-scrollbar-thumb:hover { background: var(--db-accent); }
  .canvas-page::-webkit-scrollbar-track { background: transparent; }
  /*
   * The canvas's notice (a drop it refused, a step of the history that could not be taken) stays
   * in view while the page scrolls either way, and clear of the drawers lying over the page's
   * edges: --db-side-w and --db-props-w say how far they reach, nothing while one is
   * folded or, for the inspector, while nothing is selected.
   */
  [data-drop-error] {
    position: sticky; top: 0; left: 0; z-index: 3;
    margin-left: min(var(--db-side-w, 0px), max(0px, calc(100% - 240px)));
    margin-right: min(var(--db-props-w, 0px), max(0px, calc(100% - 240px)));
  }
  [data-drop-error] .drop-error { box-shadow: var(--db-shadow-pill); }
  .canvas-surface {
    position: relative;
    margin: 0 auto;
    width: 100%;
    max-width: var(--db-sheet-w, 860px);
    /*
     * The sheet's fill is the *form's* page, not a builder panel: the drawn form's own
     * background, read off it by the canvas after every draw, white when the form is
     * transparent. A dark builder therefore shows a light form on a white sheet, and a form
     * drawn dark a dark sheet flush with the form, whatever the chrome around it. The
     * frame — outline, corners, shadow — stays builder chrome: a card line carries the edge
     * (an HDR display flattens shadows), the sheet shadow only lifts it.
     */
    background: var(--db-sheet-bg, #fff);
    border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-lg);
    box-shadow: var(--db-shadow-sheet);
    /*
     * The same breathing room on every side; the fields must not press against the sheet's
     * edge. Chrome that hangs outside a field (the drag grip at -28px) may still overhang
     * the sheet onto the page — the sheet does not clip, so nothing is lost.
     */
    padding: var(--db-space-6);
  }
  /* A wholly empty form: the renderer draws nothing, so the canvas says where the first component goes. */
  .canvas-empty-root {
    margin: 0; padding: var(--db-space-4); text-align: center; font-family: var(--db-font); font-size: var(--db-text-sm);
    color: var(--db-ink-muted);
    border: var(--db-border-w) dashed var(--db-line-input); border-radius: var(--db-radius-md); background: var(--db-surface-sunken);
  }
  /*
   * A sheet whose width the tree fixes: the inline width is the *form's* — a PDF page at its
   * paper width — so the box switches to content-box and the padding and border above wrap
   * it, rather than eating into it the way they do a device width.
   */
  .canvas-surface[data-sheet-fixed] { box-sizing: content-box; }
  /*
   * A form that draws its own frame previews it on a flush sheet: the sheet keeps
   * its fill and its room, and drops its border and shadow, so the author sees one frame.
   */
  .canvas-surface--flush { border-color: transparent; box-shadow: none; }
  /*
   * A mode's own surface in the sheet's place: a populated PDF's pages, drawn by
   * the mode, laid out where the sheet would be — the page's padding around it, the page
   * scrolling it. The sheet is put away while one is up.
   */
  .canvas-mode-surface { display: block; }
  .canvas-mode-surface[hidden] { display: none; }
  .canvas-page[data-surface] .canvas-surface { display: none; }
  /* Grips straddling the sheet's edges; dragging one sets a custom preview width. */
  .sheet-grip {
    position: absolute; top: 0; bottom: 0; width: 10px; z-index: 2;
    cursor: ew-resize; background: transparent;
    transition: background-color var(--db-motion-fast) var(--db-ease);
  }
  .sheet-grip[data-sheet-grip="left"] { left: -5px; }
  .sheet-grip[data-sheet-grip="right"] { right: -5px; }
  .sheet-grip:hover { background: color-mix(in oklab, var(--db-accent) 15%, transparent); }

  /*
   * Edit and preview. The canvas is one Tab stop: its ring sits inside the
   * pane, since the pane meets the drawers and the bar edge to edge.
   */
  .panel--canvas { position: relative; }
  .canvas-page:focus { outline: none; }
  .canvas-page:focus-visible { outline: 2px solid var(--db-focus); outline-offset: -4px; border-radius: var(--db-radius-lg); }
  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  /*
   * The canvas bar and the selection bar sit over the part of the canvas the drawers leave
   * showing: --db-side-w and --db-props-w say how far each reaches (capped as the page's margins
   * are, above). The selection bar is attached to the selected component, over its top end
   * corner: canvas-selection-place.ts measures it and sets --selection-top (from the pane's top)
   * and --selection-end (from the zone's end edge in).
   */
  /* The room itself, never drawn: what the quick add's card measures to keep clear of the drawers. */
  .canvas-room { top: 0; height: 0; visibility: hidden; }
  .canvas-bar-zone, .selection-zone, .canvas-room {
    position: absolute; z-index: var(--db-z-canvas-ui);
    /* Physical, as the drawers are (left and right in the shell): in a right-to-left page the bars must still clear the drawer, not trade sides with it. */
    left: calc(min(var(--db-side-w, 0px), max(0px, calc(100% - 240px))) + var(--db-gap, 12px));
    right: calc(min(var(--db-props-w, 0px), max(0px, calc(100% - 240px))) + var(--db-gap, 12px));
    display: flex; justify-content: center; pointer-events: none;
  }
  /* The canvas's row runs along the sheet's top edge: as wide as the sheet (never narrower than its tools), centred over it, following it across as it is panned. */
  .canvas-bar-zone { top: var(--db-gap, 12px); justify-content: center; }
  /* Over a form's sheet, the page's own two edges (above): the row's middle is the sheet's. */
  :host(:not([data-phone])) .panel--canvas:has(> .canvas-page:not([data-surface])) .canvas-bar-zone { left: var(--page-start); right: var(--page-end); }
  /* Room for the bars, so neither covers the sheet's first or last row. */
  .panel--canvas[data-canvas-bar-shown] .canvas-page { padding-top: calc(var(--db-gap, 12px) + 52px); }
  .selection-zone { top: var(--selection-top, var(--db-gap, 12px)); justify-content: flex-end; padding-inline-end: var(--selection-end, 0px); }
  .panel--canvas[data-dragging] .selection-zone { display: none; }
  .canvas-bar-zone[hidden], .selection-zone[hidden], .canvas-devices[hidden], .canvas-zoom[hidden], .canvas-previewing[hidden], .canvas-bar[hidden] { display: none; }
  /*
   * Both bars answer the room the drawers leave them: each zone is a container. A wide canvas
   * shows the width buttons and a mode's worded tools at the row's start (their wrapper lays
   * out nothing of its own); a narrow one folds them behind one button, opened as a card under
   * it. The selection bar lets the component's name give way first, and drops it where even
   * its buttons are tight: the inspector names the selection too.
   */
  .canvas-bar-zone { container: db-canvas-bar / inline-size; }
  .selection-zone { container: db-selection-bar / inline-size; }
  /* The start: the widths, then a mode's worded tools (they lead when there are no widths, on a PDF layout's fixed page).
     Before the narrow row's rules, which fold it into a card: same weight, so the later one wins. */
  .canvas-more-pop, .canvas-tool.canvas-more { grid-column: 1; grid-row: 1; justify-self: start; }
  .canvas-more-pop { display: inline-flex; align-items: center; gap: var(--db-space-2); min-width: 0; }
  .canvas-tool.canvas-more { display: none; }
  @container db-canvas-bar (max-width: 519px) {
    .canvas-bar { position: relative; }
    .canvas-tool.canvas-more { display: inline-flex; }
    .canvas-more-pop {
      position: absolute; top: calc(100% + var(--db-space-2)); inset-inline-start: 0;
      display: none; flex-direction: column; align-items: stretch; gap: var(--db-space-1);
      padding: var(--db-space-1); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg);
      background: var(--db-surface); box-shadow: var(--db-shadow-overlay);
    }
    .canvas-bar[data-more-open] .canvas-more-pop { display: flex; }
    .canvas-more-pop .canvas-actions { flex-direction: column; align-items: stretch; }
    .canvas-more-pop .canvas-devices:not([hidden]) + .canvas-actions { padding: var(--db-space-1) 0 0; border-top: var(--db-border-w) solid var(--db-line-divider); }
    .canvas-more-pop .canvas-tool[data-tip]::after { display: none; }
    .canvas-more-pop .canvas-word { justify-content: flex-start; }
    .canvas-stepper-text { max-width: 14ch; }
  }
  @container db-canvas-bar (max-width: 299px) {
    .canvas-stepper-text, .canvas-previewing { display: none; }
  }
  @container db-selection-bar (max-width: 359px) {
    .selection-name { display: none; }
  }
  .canvas-bar, .selection-bar {
    pointer-events: auto; display: flex; align-items: center; gap: var(--db-space-1); max-width: 100%;
    padding: var(--db-space-1); border-radius: var(--db-radius-pill); font-family: var(--db-font); font-size: var(--db-text-sm);
  }
  /*
   * The row: no pill of its own, the backdrop's colour behind it so the sheet scrolled under
   * it stays out of its way. Three columns: the start's tools, the steps centred, the zoom at
   * the end.
   */
  .canvas-bar {
    display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); column-gap: var(--db-space-2);
    inline-size: max(min(100%, var(--page-sheet, 100%)), min(100%, 520px));
    translate: var(--page-pan-x, 0px) 0;
    padding: 0; border-radius: 0 0 var(--db-radius-lg) var(--db-radius-lg); background: var(--db-backdrop, transparent); color: var(--db-ink-muted);
    /* The gap above it too, so a sheet scrolled up passes under one band, not a sliver above it. */
    box-shadow: 0 calc(-1 * var(--db-gap, 12px)) 0 var(--db-backdrop, transparent);
  }
  .canvas-devices, .canvas-actions { display: inline-flex; align-items: center; gap: 2px; }
  .canvas-actions:not(:has(> :not([hidden]))) { display: none; }
  .canvas-mid { grid-column: 2; grid-row: 1; display: inline-flex; align-items: center; gap: var(--db-space-1); min-width: 0; }
  /* The zoom: out, in, Fit and the level (which goes back to 100%). */
  .canvas-zoom { grid-column: 3; grid-row: 1; justify-self: end; display: inline-flex; align-items: center; gap: 2px; }
  .canvas-zoom-word { inline-size: auto; min-inline-size: 32px; padding: 0 var(--db-space-2); font: inherit; font-weight: 500; font-variant-numeric: tabular-nums; }
  .canvas-zoom-word[data-canvas-zoom-level] { min-inline-size: 48px; }
  /* After the row's own rules, which they change (same weight, so the later one wins). */
  @container db-canvas-bar (max-width: 519px) {
    /* The ends as wide as they are, the middle what is left (centred in it): three equal columns let the zoom run under the middle. */
    .canvas-bar { grid-template-columns: auto minmax(0, 1fr) auto; }
    .canvas-mid { justify-self: center; max-inline-size: 100%; overflow: hidden; }
  }
  /* Tighter, the zoom keeps out and in: Fit has its key (0), and the steps reach 100% again. */
  @container db-canvas-bar (max-width: 399px) {
    .canvas-zoom .canvas-zoom-word { display: none; }
  }
  /* A mode's worded action (Suggest mappings): a tool as wide as its words. */
  .canvas-tool.canvas-word { inline-size: auto; padding: 0 var(--db-space-3); font: inherit; font-weight: 500; white-space: nowrap; }
  .canvas-tool[hidden] { display: none; }
  .canvas-stepper { display: inline-flex; align-items: center; gap: 2px; color: var(--db-ink); }
  .canvas-stepper[hidden] { display: none; }
  .canvas-stepper-text { padding: 0 var(--db-space-2); font-weight: 500; white-space: nowrap; max-width: 28ch; overflow: hidden; text-overflow: ellipsis; }
  .canvas-tool:disabled { opacity: .4; cursor: default; }
  .canvas-tool:disabled:hover { background: transparent; color: var(--db-ink-muted); }
  .canvas-tool, .selection-btn {
    display: inline-flex; align-items: center; justify-content: center; flex: none;
    inline-size: 32px; block-size: 32px; padding: 0; border: 0; border-radius: var(--db-radius-pill);
    background: transparent; color: inherit; cursor: pointer;
    transition: background-color var(--db-motion-fast) var(--db-ease);
  }
  .canvas-tool svg, .selection-btn svg { inline-size: var(--db-icon-size); block-size: var(--db-icon-size); }
  .canvas-tool { color: var(--db-ink-muted); }
  .canvas-tool:hover { background: var(--db-surface-hover); color: var(--db-ink); }
  .canvas-tool[aria-pressed="true"] { background: var(--db-accent-soft); color: var(--db-accent-text); }
  .canvas-previewing { padding: 0 var(--db-space-2) 0 var(--db-space-3); font-weight: 600; color: var(--db-ink); }
  /* The selection bar is the studio's one dark part: the selected colour, its own focus ring. */
  .selection-bar { background: var(--db-selected); color: var(--db-selected-ink); box-shadow: var(--db-shadow-overlay); }
  .selection-name {
    flex: 0 1 auto; padding: 0 var(--db-space-3); font-weight: 600; min-width: 0; max-width: 24ch;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .selection-btn:hover:not(:disabled) { background: color-mix(in oklab, var(--db-selected-ink) 16%, transparent); }
  .selection-btn:disabled { opacity: .4; cursor: default; }
  .selection-btn:focus-visible { outline: 2px solid var(--db-focus-on-dark); outline-offset: -2px; }
  .selection-btn[data-selection-action="delete"] { margin-inline-start: var(--db-space-1); }
  /* The canvas's icon buttons carry the shared tooltips (TIP_STYLES): below the canvas bar, above the selection bar (below it when it is held to the top edge). */
  .selection-btn[data-tip]::after { top: auto; bottom: calc(100% + 10px); }
  .selection-zone[data-held] .selection-btn[data-tip]::after { top: calc(100% + 10px); bottom: auto; }
  @media (pointer: coarse) {
    .canvas-tool, .selection-btn { inline-size: 44px; block-size: 44px; }
  }
  @media (forced-colors: active) {
    .canvas-bar, .selection-bar { border: 1px solid CanvasText; }
    .selection-btn:disabled { color: GrayText; opacity: 1; }
  }
  .selection-btn[hidden] { display: none; }
  /*
   * The phone tier: the shell's data-phone, set on this element. The canvas is the
   * phone's width and has no toolbar: Try it is on the top row, zoom and Show hidden are in the menu drawer. Two pills stay, each only
   * when it applies: the steps stepper, and Previewing. The selection bar
   * runs the width above the bottom bar, Edit first, not attached to the component.
   */
  :host([data-phone]) .canvas-more,
  :host([data-phone]) .canvas-more-pop,
  :host([data-phone]) .canvas-zoom { display: none; }
  :host([data-phone]) .canvas-bar-zone { inset-inline: var(--db-gap, 8px); justify-content: flex-start; }
  :host([data-phone]) .canvas-bar-zone:not(:has(.canvas-stepper:not([hidden]), .canvas-previewing:not([hidden]))) { display: none; }
  :host([data-phone]) .canvas-bar { min-block-size: 44px; }
  :host([data-phone]) .canvas-tool { inline-size: 40px; block-size: 40px; }
  :host([data-phone]) .canvas-stepper { border-inline-end: 0; margin-inline-end: 0; }
  :host([data-phone]) .canvas-stepper-text { max-width: 24ch; }
  :host([data-phone]) .canvas-page {
    padding-inline: var(--db-gap, 8px);
    padding-bottom: calc(var(--db-bottom-bar-h, 0px) + var(--db-gap, 8px));
    touch-action: pan-x pan-y;
  }
  :host([data-phone]) .panel--canvas:not(:has(.canvas-stepper:not([hidden]), .canvas-previewing:not([hidden]))) .canvas-page { padding-top: var(--db-gap, 8px); }
  :host([data-phone]) .panel--canvas[data-selection-shown] .canvas-page { padding-bottom: calc(var(--db-bottom-bar-h, 0px) + 2 * var(--db-gap, 8px) + 48px); }
  :host([data-phone]) .canvas-surface:not([data-sheet-fixed]) { width: 100% !important; max-width: none !important; }
  :host([data-phone]) .sheet-grip { display: none; }
  :host([data-phone]) .panel--canvas[data-try-shown] .canvas-page { padding-right: var(--db-gap, 8px); }
  :host([data-phone]) .selection-zone { inset-inline: var(--db-gap, 8px); top: auto; bottom: calc(var(--db-bottom-bar-h, 0px) + var(--db-gap, 8px)); justify-content: center; padding-inline-end: 0; }
  :host([data-phone]) .selection-bar { width: 100%; min-block-size: 48px; padding: 2px; }
  :host([data-phone]) .selection-name { flex: 1; min-width: 0; padding: 0 var(--db-space-1); }
  :host([data-phone]) .selection-btn { inline-size: 44px; block-size: 44px; }
  :host([data-phone]) .selection-btn[data-tip]::after { display: none; }
  /* The smallest phones (320 wide): seven 44px buttons and their gaps overflow, Delete last; 40px and no gaps fit. */
  @container db-selection-bar (max-width: 359px) {
    :host([data-phone]) .selection-bar { gap: 0; }
    :host([data-phone]) .selection-btn { inline-size: 40px; }
    :host([data-phone]) .selection-btn[data-selection-action="delete"] { margin-inline-start: 0; }
  }
`;

/**
 * The tokens the canvas chrome reads on the sheet: the selection ring, drop line, hover outline
 * and agent-touched outline (accent, focus), the type chips and empty wells (accent-soft,
 * accent-text, surface, surface-sunken, ink, ink-muted, line-input), and the drag grip, which
 * overhangs the sheet but is drawn whole from one palette (surface-hover, line-card).
 */
const SHEET_CHROME_TOKENS = [
  "db-accent",
  "db-accent-soft",
  "db-accent-text",
  "db-focus",
  "db-surface",
  "db-surface-sunken",
  "db-surface-hover",
  "db-ink",
  "db-ink-muted",
  "db-line-input",
  "db-line-card"
] as const;

/**
 * The on-sheet tokens per sheet scheme. The chrome sits on the *form's* sheet, which
 * wears the page colour of the binding that draws it, so it is judged against that sheet and not
 * against the builder's page: the dark builder's accent is 2.5:1 on a white sheet, the light builder's is dim
 * on a dark one. The renderer carries data-sheet-scheme (the canvas panel sets it from the scheme
 * the form is drawn in), and each block redeclares the tokens from the light list or the dark
 * map, so no colour is typed here. Not under forced colours, where the host's system-colour
 * mapping must stay in force.
 */
function sheetSchemeRules(): string {
  const block = (scheme: "light" | "dark", read: (name: string) => string): string =>
    `:host([data-sheet-scheme="${scheme}"]) { ${SHEET_CHROME_TOKENS.map((name) => `--${name}: ${read(name)};`).join(" ")} }`;
  return `@media not (forced-colors: active) {
    ${block("light", studioLightValue)}
    ${block("dark", (name) => STUDIO_DARK_TOKENS[name] ?? studioLightValue(name))}
  }`;
}

/**
 * Chrome the canvas layers over the rendered form. Every rule here is deliberately additive —
 * selection uses `outline` rather than a border or box-shadow, and drop zones only draw on
 * hover — so that nothing on the canvas shifts a field's position relative to where the live
 * form puts it. That restraint is what makes the preview trustworthy.
 *
 * Loaded into `<datum-form-renderer>`'s shadow root via its `extraStyles`, so it reaches the
 * decorated markup while the form's own CSS isolation boundary still holds.
 *
 * What the rules are for, said here rather than in the stylesheet (which ships in the bundle):
 *
 * - `.db-handle, .db-tag, .db-empty`: The chrome is the *builder's* UI, so it wears the builder's
 *   typography even though it lives inside the form's shadow root. --db-* custom properties inherit
 *   across the boundary from the canvas panel, and the form now states its own font rather than passing
 *   the host's down, so the two vocabularies stay separate in both directions.
 *
 * - `.db-leaf`: Edit mode: a field is one click target, so a click selects and never types. The
 *   field's leaf (the binding's drawing) is HTML inert, which takes its controls out of the pointer's
 *   reach, the Tab order and the selection; the leaf draws no box of its own. A container is never
 *   inert: the step and tab controls stay live, since they choose what the canvas shows. Preview draws
 *   the form with no canvas hooks at all.
 *
 * - `.db-selected`: The form root has no node of its own (it cannot be dragged): its selection outline
 *   hangs on its drop zone (data-db-root), shown while the renderer says the root is selected.
 *
 * - `.db-node:hover`: Hover previews the selection, so what a click is about to select is visible
 *   before the click. Thin and dashed so it never reads as "already selected"; on the element that *is*
 *   selected the rule above wins on specificity.
 *
 * - `.db-node--container.db-selected`: A container is a different kind of thing from a field — it
 *   holds components rather than a value, and selecting one means something different (drop target,
 *   group label, its own layout). It gets a dashed outline with a wider offset that visibly encloses its
 *   children, plus a type chip, so the two are never confused at a glance.
 *
 * - `.db-handle`: Revealed by opacity, never by display: the grip sits entirely outside its node's box
 *   (in the gutter), so it must stay hit-testable while invisible — a display:none grip disappears the
 *   instant the pointer leaves the field on its way over, and an element with no box cannot be hovered
 *   to bring itself back. 24px square: WCAG 2.5.8's floor.
 *
 * - `.db-add-after`, `.db-add-line`: The quick add's + (canvas-quick-add.ts): round, on the box's
 *   bottom edge, centred over the gap below it, with the accent line across the gap while it is
 *   pointed at. A soft tint with an accent + at rest, filled with the accent only while pointed at
 *   or open, so a selected field's +s do not outshout the field; the transparent border is the
 *   circle's edge in forced colours, where the tint and the ring are dropped. It overlaps the box by 4px, so the pointer reaches it without leaving the box's
 *   hover. Hidden by display, not opacity or visibility: a hidden + takes no click, so it never
 *   covers the top of the field below, and no room, so it never makes a scroll box (a data grid's)
 *   scrollable. A container's own + is at the start of its bottom edge, not centred, and shows while
 *   the pointer is anywhere on it, its fields included: its last field's + sits at the same height,
 *   centred, and a container in a container (a tab in its tabs, often ending where it does) has its
 *   + a step further along. Each + names its place ("Add after Country"), as a tip too. One
 *   the selection toolbar would cover moves along its edge, clear of it. The first in its slot has a
 *   second + on its top edge, which adds before it. In a row laid side by side (a data grid's
 *   columns) the + is on the end edge, the line down the gap.
 *   No hover, no +: a phone or a touch screen adds with Add, after the selection.
 *
 * - `.db-node--hidden`: A component the form is currently hiding, shown only because build mode asked
 *   for it (see FormBodyOptions.includeHiddenComponents). Dimmed, ringed with a dashed line and
 *   labelled, so it is never mistaken for something an end user would see. Its tag is in full ink: the
 *   dimming takes the node's text down with it, and ink stays past 4.5:1.
 */
export const CANVAS_CHROME_STYLES = `
  ${sheetSchemeRules()}
  .db-handle, .db-tag, .db-empty {
    font-family: var(--db-font);
  }
  .db-node { position: relative; display: grid; }
  .db-leaf { display: contents; }
  /* A choice field with no options: a link-like button under the empty control that opens the options editor. */
  .db-node > .db-no-options {
    justify-self: start; margin: var(--db-space-1) 0 0; padding: 2px var(--db-space-2);
    font-family: var(--db-font); font-size: var(--db-text-sm); line-height: 1.4; font-weight: 500;
    color: var(--db-accent-text); background: var(--db-accent-soft); cursor: pointer;
    border: var(--db-border-w) dashed var(--db-accent); border-radius: var(--db-radius-sm);
    text-decoration: underline; text-underline-offset: 2px;
  }
  .db-node > .db-no-options:hover { text-decoration-thickness: 2px; }
  .db-selected { outline: 2px solid var(--db-accent); outline-offset: 4px; border-radius: 4px; }
  .db-node:hover { outline: 1px dashed var(--db-accent); outline-offset: 4px; border-radius: 4px; }
  .db-node--container.db-selected,
  .db-node--container:hover { outline-style: dashed; outline-offset: 6px; }
  /* Widest of all, and dashed: "the whole form", not one group inside it. */
  :host([data-db-root-selected]) [data-db-root] { outline: 2px dashed var(--db-accent); outline-offset: 8px; border-radius: 4px; }
  .db-node.db-dragging { opacity: .45; }

  .db-handle {
    position: absolute; inset-inline-start: -28px; top: 0; width: 24px; height: 24px;
    display: flex; align-items: center; justify-content: center; opacity: 0;
    cursor: grab; color: var(--db-ink-muted); font-size: var(--db-text-sm); line-height: 1;
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-xs);
    box-shadow: var(--db-shadow-pill);
    transition: opacity var(--db-motion-fast) var(--db-ease);
  }
  .db-handle:hover { background: var(--db-surface-hover); color: var(--db-ink); }
  /* Bridges the 4px gap between the grip and the node's edge, so :hover holds unbroken
     while the pointer crosses from the field onto the grip. */
  .db-handle::after {
    content: ""; position: absolute; inset-inline-start: 100%; top: -3px; width: 4px; height: calc(100% + 6px);
  }
  .db-handle:active { cursor: grabbing; }
  /* The grip glyph must never be the hit target — the drag and the hover belong to the span. */
  .db-handle > * { pointer-events: none; }
  .db-node--hidden { opacity: .72; }
  .db-node--hidden:not(.db-selected):not(:hover) { outline: 1px dashed var(--db-line-input); outline-offset: 4px; border-radius: 4px; }
  /*
   * What an assistant just changed: the components its write touched
   * wear the studio's focus colour for 1.5 s; the shell's highlightComponents sets and clears
   * the attribute. It has to win over every other outline a box can wear in that moment: the
   * selection, the hover preview, a container's dashed ring and a hidden component's
   * ring. So it comes after all of them, and each selector matches the weight of the rule it
   * must beat: .db-node[...] ties .db-node:hover and the container rules (0,2,0) and wins on
   * order, the hidden form outweighs the hidden ring (0,3,0), and the bare attribute covers
   * the tried form's own elements and anything else. No transition, so no motion to reduce.
   */
  [data-agent-touched],
  .db-node[data-agent-touched],
  .db-node--hidden[data-agent-touched]:not(.db-selected):not(:hover) { outline: 2px solid var(--db-focus); outline-offset: 2px; }
  .db-node--hidden > .db-tag--hidden { display: block; }
  .db-tag {
    position: absolute; inset-inline-start: 0; top: -10px; z-index: 2; display: none;
    padding: 0 var(--db-space-2); border-radius: var(--db-radius-pill); font-size: var(--db-text-xs); font-weight: 500; line-height: 18px; white-space: nowrap;
    background: var(--db-accent-soft); color: var(--db-accent-text);
  }
  /*
   * The container's type, so "this outline is a fieldset" needs no guessing: an accent badge,
   * shown while the container is hovered or selected. It hangs above the node, over the gap
   * before it, so it never covers what a binding draws at the node's top edge: a legend, a tab
   * list, a heading. Which binding draws there is not the canvas's to know. It takes no pointer,
   * so the part of it over the component above never steals that component's hover or click.
   * Only the type chip: the hidden tag below is always shown and carries a title to hover.
   */
  .db-tag:not(.db-tag--hidden) { top: auto; bottom: calc(100% + 4px); pointer-events: none; }
  /*
   * A container inside another hangs its chip at its end corner: at the start, the chip of one
   * drawn first in its parent would lie on the parent's legend or heading.
   */
  .db-node--container .db-node--container > .db-tag:not(.db-tag--hidden) { inset-inline-start: auto; inset-inline-end: 0; }
  /* A hidden container shows both tags: the type chip rises clear of the hidden tag's corner. */
  .db-node--hidden > .db-tag:not(.db-tag--hidden) { bottom: calc(100% + 12px); }
  /*
   * The hidden tag sits on the node's own top edge at the end corner, a chip on white with an
   * input line, and takes the pointer so its title can be read. It follows .db-tag and outweighs
   * it: placed before it at equal weight, its corner and fill were overridden, and the tag
   * stretched across the whole component.
   */
  .db-tag.db-tag--hidden {
    inset-inline-start: auto; inset-inline-end: 0;
    background: var(--db-surface); color: var(--db-ink); border: var(--db-border-w) solid var(--db-line-input);
  }
  .db-node:hover > .db-handle,
  .db-node.db-selected > .db-handle { opacity: 1; }
  .db-node--container:hover > .db-tag,
  .db-node--container.db-selected > .db-tag { display: block; }
  /* Hover chrome must not follow the pointer around during a drag. */
  .db-dragging .db-handle, .db-dragging .db-tag { display: none !important; }
  .db-add-after {
    position: absolute; top: calc(100% + 8px); left: 50%; translate: -50% -50%; z-index: 3;
    width: 24px; height: 24px; padding: 0; box-sizing: border-box; border: 1px solid transparent; border-radius: 50%;
    background-color: var(--db-accent-soft); color: var(--db-accent-text);
    box-shadow: 0 0 0 3px var(--db-surface); cursor: pointer; display: none;
    background-image: linear-gradient(currentColor, currentColor), linear-gradient(currentColor, currentColor);
    background-size: 10px 2px, 2px 10px; background-position: center; background-repeat: no-repeat;
  }
  .db-add-line {
    position: absolute; top: calc(100% + 7px); left: 0; right: 0; height: 2px; border-radius: 2px;
    background: var(--db-accent); pointer-events: none; display: none;
  }
  .db-node:hover:not(:has(.db-node:hover)) > .db-add-after,
  .db-node--container:hover > .db-add-after:where(:not(.db-add-before)),
  .db-add-after[aria-expanded="true"],
  .db-add-after:is(:hover, [aria-expanded="true"]) + .db-add-line { display: block; }
  .db-add-after:is(:hover, [aria-expanded="true"]) { background-color: var(--db-accent); color: var(--db-accent-ink); }
  .db-add-after:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; }
  .db-add-before { top: -8px; }
  /* A container's own + at its bottom edge's start, clear of its last field's, which is centred. */
  .db-node--container > .db-add-after:where(:not(.db-add-before)) { left: auto; inset-inline-start: 12px; translate: 0 -50%; }
  /* One container in another often ends where it does (a tab in its tabs): each level a + further along. */
  .db-node--container:where(.db-node--container .db-node--container) > .db-add-after:where(:not(.db-add-before)) { inset-inline-start: 44px; }
  .db-node--container:where(.db-node--container .db-node--container .db-node--container) > .db-add-after:where(:not(.db-add-before)) { inset-inline-start: 76px; }
  /* Moved along its edge to just short of the selection toolbar, which would cover it (canvas-selection-place.ts). */
  .db-node[data-db-plus-start] > .db-add-after:where(:not(.db-add-before)) { inset-inline-start: auto; left: var(--plus-x); translate: -50% -50%; }
  .db-node[data-db-plus-before-start] > .db-add-before { inset-inline-start: auto; left: var(--plus-before-x); translate: -50% -50%; }
  .db-add-line--before { top: -9px; }
  [data-axis="horizontal"] .db-add-after { top: 50%; left: auto; inset-inline-start: calc(100% - 4px); translate: 0 -50%; }
  [data-axis="horizontal"] .db-add-before { inset-inline-start: -20px; }
  [data-axis="horizontal"] .db-add-line { top: 0; bottom: 0; left: auto; right: auto; inset-inline-start: calc(100% + 7px); width: 2px; height: auto; }
  [data-axis="horizontal"] .db-add-line--before { inset-inline-start: -9px; }
  .db-dragging .db-add-after, .db-dragging .db-add-line { display: none !important; }
  /* !important, as the drag's: the hover rule that shows the + outweighs these, and a tap is a hover. */
  :host([data-phone]) .db-add-after, :host([data-phone]) .db-add-line { display: none !important; }
  @media (hover: none) { .db-add-after, .db-add-line { display: none !important; } }

  [data-dropzone] { border-radius: var(--db-radius-sm); }
  [data-dropzone][data-db-drag-over] { outline: 1px dashed var(--db-accent); outline-offset: 3px; }
  /*
   * An empty slot's drop zone: the one box build mode adds that the live form has no element
   * for, and it has to: an empty slot draws nothing, and an element with no box cannot be
   * hovered or hit by a drag. A slot holding components is the element the binding drew them in.
   */
  .db-stack { display: grid; gap: inherit; align-content: start; min-height: 14px; }
  .db-empty {
    margin: 0; padding: var(--db-space-4); text-align: center; font-size: var(--db-text-sm);
    color: var(--db-ink-muted);
    border: var(--db-border-w) dashed var(--db-line-input); border-radius: var(--db-radius-md); background: var(--db-surface-sunken);
  }
  /* The drop line: the accent, with a soft halo of itself. */
  .db-marker {
    background: var(--db-accent); border-radius: var(--db-radius-pill);
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--db-accent) 22%, transparent);
  }
  .db-marker[data-axis="vertical"] { height: 3px; margin: 1px 0; }
  .db-marker[data-axis="horizontal"] { width: 3px; align-self: stretch; margin: 0 1px; }

  /*
   * No reserved gutter for the drag handles: the form sits flush with the sheet's left edge,
   * and a handle (at -28px) overhangs the sheet onto the page instead — nothing clips it,
   * and the authored form keeps its real margins.
   */
  /* A phone has no drag and drop: Add inserts after the selection, Move up and down reorder. */
  :host([data-phone]) .db-handle { display: none; }
`;

// --- properties ---------------------------------------------------------

/**
 * The component tree's rows, shared by the outline panel and any host drawing `treeTabHtml`
 * inside the properties panel's styles.
 */
export const TREE_STYLES = `
  .tree-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--db-space-half); }
  .tree-row { display: flex; align-items: center; gap: var(--db-space-1); min-width: 0; }
  /* The label (two lines at most) over the type and key, the hidden chip at that line's end. */
  .tree-select {
    flex: 1; min-width: 0; min-block-size: 32px; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--db-space-2); text-align: start;
    border: var(--db-border-w) solid transparent; border-radius: var(--db-radius-sm); background: none;
    padding: var(--db-space-1) var(--db-space-2); font: inherit; font-size: var(--db-text-md); cursor: pointer; color: var(--db-ink); overflow: hidden;
    transition: background-color var(--db-motion-fast) var(--db-ease);
  }
  .tree-select:hover { background: var(--db-surface-hover); }
  .tree-select.active { border-color: var(--db-accent); background: var(--db-accent-soft); }
  .tree-label { grid-column: 1 / -1; font-weight: 500; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
  .tree-meta { color: var(--db-ink-muted); font-size: var(--db-text-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tree-hidden {
    color: var(--db-ink-muted); background: var(--db-surface-sunken); font-size: var(--db-text-xs); font-weight: 500;
    border-radius: var(--db-radius-pill); padding: 0 var(--db-space-2); white-space: nowrap; flex-shrink: 0;
  }
  .tree-delete {
    display: inline-flex; align-items: center; min-block-size: 28px;
    border: var(--db-border-w) solid var(--db-danger-line); background: var(--db-surface); color: var(--db-danger);
    border-radius: var(--db-radius-pill); padding: 0 var(--db-space-2); font: inherit; font-size: var(--db-text-xs); font-weight: 500; cursor: pointer;
  }
  .tree-delete:hover { background: var(--db-danger-soft); }
  .tree-note { margin: 0 0 var(--db-space-2); font-size: var(--db-text-sm); color: var(--db-ink-muted); }
`;

/**
 * The folded inspector's stub in the floating drawer: one small card holding its button, not a
 * strip the drawer's height. Its own sheet, since the stub paints without PROPERTIES_STYLES.
 */
export const INSPECTOR_STUB_STYLES = `
  .panel--stub { width: 44px; display: grid; justify-items: center; }
  :host([data-floating]) .panel--stub {
    height: auto; padding: var(--db-space-1) 0; overflow: visible;
    border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill); box-shadow: var(--db-shadow-card);
  }
`;

export const PROPERTIES_STYLES = `
  /*
   * The panel is a column: a fixed head and tab strip, one scrolling body, and a footer that
   * stays put. Save / Cancel / Delete must never scroll out of reach — the panel is narrow and
   * a long property list would otherwise hide the only way to commit an edit.
   */
  .panel { display: flex; flex-direction: column; overflow: hidden; }
  /*
   * The shell docks the panel in a column as tall as itself, so the body takes
   * whatever the head and the footer leave and scrolls inside it; a host that leaves the
   * panel unbounded gets a body as tall as its content, with the sticky footer covering that.
   */
  .inspector-body { flex: 1; min-height: 0; overflow: auto; }
  /*
   * Pill tabs, the studio's segmented look: transparent until chosen, the chosen one in the
   * strong --db-selected fill. 34px tall, past WCAG 2.5.8's floor.
   */
  .inspector-tabs { position: relative; display: flex; align-items: center; gap: var(--db-space-1); margin-bottom: var(--db-space-4); flex-wrap: nowrap; }
  /* While the filter searches, the body shows what it finds on every tab and the tab list steps aside. */
  .inspector-tabs[hidden] { display: none; }
  /*
   * The Form panel names what it edits above its tabs: with two inspectors on
   * screen, the tabs alone would not say which tree's root this one is for.
   */
  .inspector-head { justify-content: flex-start; margin-bottom: var(--db-space-3); }
  .inspector-head strong { font-size: var(--db-text-lg); font-weight: 600; line-height: 1.2; }
  /* The filter sits between the name and the tabs. */
  .inspector-filter {
    margin-bottom: var(--db-space-3);
    container: db-inspector-filter / inline-size;
    display: grid; grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .inspector-find-box, .inspector-find-line { grid-column: 1 / -1; }
  /* The box is the shared one (SHARED_CONTROL_STYLES); "Show set only" ends its row and the box takes the rest. */
  .inspector-filter input { width: 100%; }
  /*
   * The box and "Show set only" share a row while the box keeps room for its placeholder; in a narrower
   * panel (the Form panel) the toggle ends the line under the box, beside what the line says and Clear,
   * rather than squeeze the box or take a row of its own.
   */
  .inspector-find-box { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-1); }
  .inspector-find-box input { flex: 1 1 9.5rem; min-width: 0; }
  /*
   * "Show set only": a tool switched on, worded. Quiet at rest (muted words, no fill, no edge), the
   * pale accent while it is on, as the studio's other switched-on tools are.
   */
  .inspector-set-only {
    appearance: none; flex: none; min-block-size: var(--db-control-h); padding: 0 var(--db-space-2);
    border: var(--db-border-w) solid transparent; border-radius: var(--db-radius-md); background: transparent;
    color: var(--db-ink-muted); font: inherit; font-size: var(--db-text-sm); font-weight: 500; white-space: nowrap; cursor: pointer;
    transition: background-color var(--db-motion-fast) var(--db-ease), color var(--db-motion-fast) var(--db-ease);
  }
  .inspector-set-only:hover { color: var(--db-ink); background: var(--db-surface-hover); }
  .inspector-set-only[aria-pressed="true"], .inspector-set-only[aria-pressed="true"]:hover { color: var(--db-accent-text); background: var(--db-accent-soft); }
  @media (forced-colors: active) {
    .inspector-set-only[aria-pressed="true"]:not(:focus-visible) { outline: 2px solid Highlight; outline-offset: -2px; }
  }
  /* Under the box while it searches: what it found, and Clear at the line's end. Empty, it takes no room. */
  .inspector-find-line { display: flex; align-items: baseline; justify-content: space-between; gap: var(--db-space-2); }
  .inspector-find-line[data-active] { margin-top: var(--db-space-2); }
  /* A long word typed with no space (it is quoted back when nothing matches) wraps inside itself rather than run past the card. */
  .inspector-find-count { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  .inspector-find-line .link-btn { flex: none; font-size: var(--db-text-sm); }
  /* While all help is shown, at the top of the body: that it is, and Hide at the line's end. */
  .inspector-all-help { display: flex; align-items: baseline; justify-content: space-between; gap: var(--db-space-2); margin-block-end: var(--db-space-3); }
  .inspector-all-help p { margin: 0; min-width: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  .inspector-all-help .link-btn { flex: none; font-size: var(--db-text-sm); }
  /* A narrow panel (the Form panel): the box alone on its row; the line under it says what is listed, then "Show set only" and Clear. */
  @container db-inspector-filter (max-width: 15.75rem) {
    .inspector-find-box, .inspector-find-line { display: contents; }
    .inspector-find-box input { grid-column: 1 / -1; }
    .inspector-find-count, .inspector-set-only, .inspector-find-line .link-btn { grid-row: 2; align-self: center; margin-top: var(--db-space-1); }
    .inspector-find-count { grid-column: 1; }
    .inspector-set-only { grid-column: 2; min-block-size: 1.75rem; }
    .inspector-find-line .link-btn { grid-column: 3; margin-left: var(--db-space-2); }
  }
  .inspector-filter input::placeholder, .property-row input::placeholder { color: var(--db-ink-subtle); }
  .inspector-tab {
    appearance: none; display: inline-flex; align-items: center; gap: var(--db-space-2);
    min-block-size: 34px; padding: 0 var(--db-space-3);
    border: 0; border-radius: var(--db-radius-pill);
    background: transparent; color: var(--db-ink-muted);
    font: inherit; font-size: var(--db-text-base); font-weight: 500; cursor: pointer;
    transition: background-color var(--db-motion-fast) var(--db-ease), color var(--db-motion-fast) var(--db-ease);
  }
  .inspector-tab:hover { color: var(--db-ink); background: var(--db-surface-hover); }
  .inspector-tab.active, .inspector-tab.active:hover { color: var(--db-selected-ink); background: var(--db-selected); }
  /* A tab's count (Logic's rules): a small chip, its number also in the tab's name. */
  .inspector-tab-count {
    min-inline-size: 18px; padding: 0 var(--db-space-1); border-radius: var(--db-radius-pill);
    background: var(--db-surface-sunken); color: var(--db-ink); font-size: var(--db-text-xs); font-weight: 600; line-height: 18px; text-align: center;
  }
  .inspector-tab.active .inspector-tab-count { background: color-mix(in oklab, var(--db-selected-ink) 22%, transparent); color: var(--db-selected-ink); }
  /* The component's name over its tabs, its type beside it (for example "Legal business name · Short text"). */
  .inspector-title { display: flex; align-items: baseline; gap: var(--db-space-2); min-width: 0; margin-bottom: var(--db-space-3); }
  .inspector-title strong { font-size: var(--db-text-lg); font-weight: 600; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .inspector-title span { color: var(--db-ink-muted); font-size: var(--db-text-sm); white-space: nowrap; }
  /* The tabs may wrap among themselves (a narrow drawer, the Form panel's). */
  .inspector-tablist { min-width: 0; display: flex; gap: var(--db-space-1); flex-wrap: wrap; }
  /*
   * The head's ⋯: what is about the component rather than a setting of it (its JSON), at the end
   * of the name's row. Its anchor gives back what the button is taller than the name, so the row
   * keeps the name's height; the button keeps its full hit area, inside the head's padding.
   */
  .inspector-more-anchor {
    position: relative; flex: none; display: flex; align-self: center;
    margin-inline-start: auto; margin-block: calc(-1 * var(--db-space-2));
  }
  /* The shared menu (SHARED_PATTERN_STYLES), dropped from the ⋯. Its block padding is what takes its two items over the whole of the filter's button and the tabs under it, with no sliver of either left to press. */
  .inspector-menu { position: absolute; inset-inline-end: 0; top: calc(100% + var(--db-space-1)); padding-block: var(--db-space-2); }
  /* An item that is ticked while it is on: the tick at its end, in the item's own ink, its room kept while it is off. */
  .inspector-menu .menu-item { white-space: nowrap; }
  .inspector-menu .menu-item[aria-checked]::after {
    content: ""; flex: none; box-sizing: border-box; inline-size: 6px; block-size: 11px; margin-inline: auto var(--db-space-half);
    border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: translateY(-1.5px) rotate(45deg); visibility: hidden;
  }
  .inspector-menu .menu-item[aria-checked="true"]::after { visibility: visible; }
  /* On a phone, before Delete: a hairline that sets the one press that takes something away apart from the rest. */
  .inspector-menu-sep { flex: none; block-size: var(--db-border-w); margin: var(--db-space-1) var(--db-space-2); background: var(--db-line-divider); }
  .style-options { border: 0; margin: 0 0 var(--db-space-4); padding: 0; display: grid; gap: var(--db-space-2); }
  .style-option { display: flex; align-items: flex-start; gap: var(--db-space-2); min-block-size: 24px; font-size: var(--db-text-md); cursor: pointer; }
  /* The caption's first line centred on the 24px box. */
  .style-option-text { display: grid; gap: 2px; padding-top: 3px; }
  .style-option-help { color: var(--db-ink-muted); font-size: var(--db-text-sm); }
  .style-option-group { border: 0; margin: 0; padding: 0; display: grid; gap: var(--db-space-2); }
  .style-options legend, .style-option-group legend { padding: 0; margin-bottom: var(--db-space-2); font-size: var(--db-text-md); font-weight: 600; color: var(--db-ink); }
  /*
   * The footer spans the drawer edge to edge (it gives the panel's padding back) under a
   * divider: Delete at the start, the secondary Cancel and the strong commit at the end.
   */
  .inspector-footer {
    position: sticky; bottom: calc(-1 * var(--db-space-3)); z-index: 1;
    display: flex; flex-direction: column; gap: var(--db-space-2);
    margin: var(--db-space-3) calc(-1 * var(--db-space-4)) calc(-1 * var(--db-space-3)); padding: var(--db-space-3) var(--db-space-4);
    border-top: var(--db-border-w) solid var(--db-line-divider); background: var(--db-surface);
  }
  /* On a phone, with nothing to apply and nothing wrong: kept in the markup for a keystroke to fill, and not drawn. */
  .inspector-footer[hidden] { display: none; }
  .inspector-footer-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-2); }
  /* Delete is last in the markup so Tab reaches Discard and Apply first, and still draws first. */
  .inspector-footer-row > [data-inspector-delete] { order: -1; }
  .inspector-footer .spacer { flex: 1; }
  .inspector-footer .btn.primary { background: var(--db-selected); border-color: var(--db-selected); color: var(--db-selected-ink); }
  .inspector-footer .btn.primary:hover:not(:disabled) { background: color-mix(in oklab, var(--db-selected) 84%, var(--db-surface)); border-color: var(--db-selected); }
  /* Waiting for Save: the warn ink and a dot, so the state is a word and a mark, not a hue alone. */
  .dirty-flag { display: inline-flex; align-items: center; gap: var(--db-space-1); font-size: var(--db-text-sm); font-weight: 500; color: var(--db-warn); }
  .dirty-flag::before { content: ""; inline-size: 8px; block-size: 8px; border-radius: 50%; background: currentColor; }
  /*
   * The line above Save: what holds it back, and the way there. One problem shows its message;
   * several show their count, which opens their list.
   */
  .problem-summary {
    appearance: none; display: block; width: 100%; min-block-size: 32px; text-align: start; cursor: pointer;
    padding: var(--db-space-2) var(--db-space-3); border-radius: var(--db-radius-md);
    border: var(--db-border-w) solid var(--db-danger-line); background: var(--db-danger-soft);
    font: inherit; font-size: var(--db-text-sm); color: var(--db-danger);
  }
  .problem-summary:hover .problem-summary__count { text-decoration: underline; text-underline-offset: 2px; }
  .problem-summary__count { font-weight: 600; }
  .problem-summary[aria-expanded]::after { content: ""; display: inline-block; flex: none; width: 6px; height: 6px; margin-inline: var(--db-space-2) 0; border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--db-motion-fast) var(--db-ease); }
  .problem-summary[aria-expanded="true"]::after { transform: rotate(45deg); }
  .problem-list {
    list-style: none; margin: 0; padding: var(--db-space-1); display: grid; gap: var(--db-space-half);
    border: var(--db-border-w) solid var(--db-danger-line); background: var(--db-danger-soft);
    border-radius: var(--db-radius-md); max-height: 160px; overflow: auto;
  }
  .problem-item {
    appearance: none; width: 100%; min-block-size: 28px; text-align: start; background: none; border: none; cursor: pointer;
    padding: var(--db-space-1) var(--db-space-2); border-radius: var(--db-radius-sm);
    font: inherit; font-size: var(--db-text-sm); color: var(--db-danger);
  }
  .problem-item:hover { background: var(--db-surface); }
  .problem-item strong { color: var(--db-ink); margin-inline-end: var(--db-space-1); }
  /* A problem's message under its box, and the box it names. */
  .field-error { margin: var(--db-space-1) 0 0; font-size: var(--db-text-sm); color: var(--db-danger); }
  /* The box a problem names: see .property-row input[aria-invalid] after the field rules, which it has to follow. */
  /* Read out, never shown: what a refused Save or a jump to a problem says. */
  .sr-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  /*
   * Sections fold like the rules and translations do. No box: each is a plain heading row
   * (sentence case, the muted 12px heading) with a divider above it, and its rows beneath.
   */
  .inspector-section { border-top: var(--db-border-w) solid var(--db-line-divider); }
  .inspector-body > .inspector-section:first-child { border-top: 0; }
  .inspector-section > summary {
    cursor: pointer; list-style: none; min-block-size: 40px; padding: var(--db-space-2) 0; display: flex; align-items: center;
    gap: var(--db-space-2); font-size: var(--db-text-sm); font-weight: 600; letter-spacing: .02em; color: var(--db-ink-muted);
  }
  .inspector-section > summary:hover { color: var(--db-ink); }
  .inspector-section > summary::-webkit-details-marker { display: none; }
  .inspector-section > summary::before, .rule > summary::before { content: ""; display: inline-block; flex: none; width: 6px; height: 6px; margin-inline: 2px 4px; border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--db-motion-fast) var(--db-ease); }
  .inspector-section[open] > summary::before, .rule[open] > summary::before { transform: rotate(45deg); }
  .inspector-section-body { padding: var(--db-space-1) 0 var(--db-space-2); }
  /*
   * A section's heading stays at the top of the scrolling body while its section is in view, on
   * the panel's own ground so no row shows through it, and under the menus and dialogs (z-index 1,
   * below the popover layer; the dialogs are in the top layer). The next section's heading pushes
   * it away. Moving focus back up into a box under it scrolls the box clear (scroll-padding): the
   * heading is 44px at most.
   */
  .inspector-body { scroll-padding-top: calc(44px + var(--db-space-2)); }
  .inspector-section > summary { position: sticky; top: 0; z-index: 1; background: var(--db-surface); }
  /*
   * A folded section says what is inside after its name: quiet, smaller, on the name's line, cut
   * with an ellipsis rather than wrapping the heading. The ellipsis cuts the names, never the "+N"
   * after them. A screen reader reads the whole list from the off-screen text beside it instead.
   */
  .inspector-section > summary:has(> .inspector-section-summary) { white-space: nowrap; }
  .inspector-section-summary {
    display: flex; gap: .3em; min-width: 0;
    font-size: var(--db-text-xs); font-weight: 400; letter-spacing: normal; color: var(--db-ink-subtle);
  }
  .inspector-section-summary-names { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .inspector-section-summary-more { flex: none; }
  .inspector-section-summary-full, .list-summary-full { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  .inspector-section[open] > summary > :is(.inspector-section-summary, .inspector-section-summary-full) { display: none; }
  /*
   * What a search finds: a group per run of one tab's section, under the muted heading
   * "Tab · Section", like a section's own; and the line that opens what only choices or help hold.
   */
  .inspector-found { border-top: var(--db-border-w) solid var(--db-line-divider); }
  .inspector-body > .inspector-found:first-child { border-top: 0; }
  .inspector-found-heading {
    margin: 0; min-block-size: 40px; padding: var(--db-space-2) 0; display: flex; align-items: center;
    font-size: var(--db-text-sm); font-weight: 600; letter-spacing: .02em; color: var(--db-ink-muted);
  }
  /* A rule among them is a row of its group, not a card of its own. */
  .inspector-found .rule { border: 0; border-radius: 0; margin: 0; background: none; }
  .inspector-found .rule + .rule { border-top: var(--db-border-w) solid var(--db-line-divider); }
  .inspector-found .rule > summary { padding-inline: 0; border-radius: 0; }
  .inspector-found .rule > summary:hover { background: none; color: var(--db-ink); }
  .inspector-found .rule-body { padding-inline: 0; }
  .inspector-found-more {
    appearance: none; display: flex; align-items: center; gap: var(--db-space-2); width: 100%; min-block-size: 40px;
    padding: var(--db-space-2) 0; border: 0; border-top: var(--db-border-w) solid var(--db-line-divider); background: none;
    font: inherit; font-size: var(--db-text-sm); font-weight: 600; letter-spacing: .02em; color: var(--db-ink-muted); text-align: start; cursor: pointer;
  }
  .inspector-found-more:hover { color: var(--db-ink); }
  .inspector-found-more::before { content: ""; display: inline-block; flex: none; width: 6px; height: 6px; margin-inline: 2px 4px; border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--db-motion-fast) var(--db-ease); }
  .inspector-found-more[aria-expanded="true"]::before { transform: rotate(45deg); }
  /* Advisory, not a refusal — amber, and Save stays live. */
  .css-class-warning { margin: calc(-1 * var(--db-space-2)) 0 var(--db-space-3); font-size: var(--db-text-sm); color: var(--db-warn); }
  /* A note the tree's owner makes about a box: advisory like the class warning, never counted against Save. */
  .field-note { margin: var(--db-space-1) 0 0; font-size: var(--db-text-sm); color: var(--db-warn); }
  .field-note[data-severity="error"] { color: var(--db-danger); }
  /* A line that only informs (a rule calculates the answer): muted, never amber. */
  .field-note[data-severity="info"] { color: var(--db-ink-muted); }
  /* Notes about the component as a whole, or about a box this tab does not draw: above the sections. */
  .inspector-notes { display: grid; gap: var(--db-space-1); margin: 0 0 var(--db-space-3); }
  .inspector-notes .field-note { margin: 0; }
  /*
   * Label above input, not beside it. The panel is a narrow column; a fixed label gutter took
   * a third of it and left every text box too short to read a label or an id in. Stacking
   * gives the input the panel's full width, which is where the author is actually working.
   */
  .property-row { display: grid; gap: calc(var(--db-space-1) + var(--db-space-half)); margin-bottom: var(--db-space-4); font-size: var(--db-text-md); }
  /* A row the filter leaves out: its own display would otherwise win over the hidden attribute. */
  .property-row[hidden] { display: none; }
  /* What is written under such a row goes with it, and so does the ID card once both its rows are left out. */
  .property-row[hidden] + .options-note, .property-row[hidden] + .options-note + .options-note { display: none; }
  .inspector-about:has(> .property-row[hidden]):not(:has(> .property-row:not([hidden]))) { display: none; }
  .property-row > strong, .property-row > span:first-child, .property-label strong { font-size: var(--db-text-md); color: var(--db-ink); font-weight: 500; }
  .property-row input[type="text"], .property-row input[type="number"], .property-row select {
    border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md); min-block-size: var(--db-control-h); padding: 0 var(--db-space-3); width: 100%;
    background: var(--db-surface); color: var(--db-ink); font: inherit; font-size: var(--db-text-base);
  }
  /* After the field rules, so the danger border wins over theirs. */
  .property-row input[aria-invalid="true"], .property-row select[aria-invalid="true"], .property-row textarea[aria-invalid="true"] {
    border-color: var(--db-danger);
  }
  /* A text written in sentences: a box that grows with it to four lines (growing-text.ts). */
${GROWING_TEXT_STYLES}
  /* Saves to: the whole path, however many lines it takes. */
  [data-saved-as] .grow-box { --grow-max: none; }
  /* Open larger, under the box's end corner. */
  .open-larger { justify-self: end; }
  .open-larger[hidden] { display: none; }
  .property-static { color: var(--db-ink-muted); font-family: var(--db-font-mono); font-size: var(--db-text-sm); word-break: break-all; }
  /*
   * A property with a description gets a "?" beside its label. The text is one click away
   * (or a hover, through the button's title) rather than always on screen: most rows do not
   * need it, and a panel of hints would bury the controls. See labeledRowHtml. The toggle is a
   * 24px round chip (WCAG 2.5.8's floor). While its note is open it is switched on, in the pale
   * accent with an accent edge (3:1 and more on the panel, its "?" 4.5:1 and more on the tint), not a
   * solid fill: with every note open a column of dark dots was the heaviest thing in the panel.
   */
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
  .property-help { margin: 0; font-size: var(--db-text-sm); line-height: 1.4; color: var(--db-ink-muted); }
${CHOICE_HELP_STYLES}
  /* Two settings that go together, side by side where there is room; spaced below as one row is. */
${SETTING_PAIR_STYLES}
  .property-pair { margin-bottom: var(--db-space-4); }
  pre { margin: 0; background: var(--db-surface-sunken); border: var(--db-border-w) solid var(--db-line-divider); border-radius: var(--db-radius-md); padding: var(--db-space-3); font-family: var(--db-font-mono); font-size: var(--db-text-sm); max-height: 340px; overflow: auto; }
  /*
   * JSON tab. The viewer is the tab's whole body: edge to edge across the panel (the body
   * gives the panel's padding back, as the footer does) and as tall as the rail lets the body
   * be, the editor's own scroller doing the scrolling. The <pre> the markup carries is the
   * text's source, and what shows until the panel mounts the editor beside it — hidden from
   * then on, but still there for a host that reads the JSON from the DOM (see
   * DatumBuilderPropertiesElement.mountJsonViewer). Where nothing bounds the rail the body
   * grows with the document to its usual cap and scrolls itself, as it did for the <pre>.
   */
  .inspector-body:has(> [data-json-view]) { display: flex; flex-direction: column; margin: 0 calc(-1 * var(--db-space-4)); }
  [data-json-view] { flex: 1; min-height: 0; max-height: none; border-radius: 0; border-width: var(--db-border-w) 0; }
  [data-json-view][hidden] { display: none; }
  .json-editor {
    flex: 1; min-height: 240px; display: flex; flex-direction: column;
    border-top: var(--db-border-w) solid var(--db-line-divider); border-bottom: var(--db-border-w) solid var(--db-line-divider);
  }
  .json-editor > .cm-editor { flex: 1; min-height: 0; }
  /*
   * The inspector's JSON is a box to edit: the textarea is the box until the editor
   * mounts, and for good if it never does. The line about children sits above it and a problem
   * under it, each its own height, the box taking the rest.
   */
  textarea.json-edit {
    width: 100%; min-height: 240px; resize: none; padding: var(--db-space-3);
    font-family: var(--db-font-mono); font-size: var(--db-text-sm); line-height: 1.5;
    color: var(--db-ink); background: var(--db-surface-sunken);
  }
  .inspector-body:has(> [data-json-view]) > .json-note,
  .inspector-body:has(> [data-json-view]) > .json-error { flex: none; margin: var(--db-space-2) var(--db-space-4); }
  .json-note { font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /*
   * A checkbox's caption belongs beside it, not above: the control is the smaller half. The box
   * is the shared one (SHARED_CONTROL_STYLES): 24px square, WCAG 2.5.8's floor for a target
   * (Required, a PDF layout's title setting), in the strong fill when ticked.
   */
  .property-row:has(> input[type="checkbox"]) {
    grid-template-columns: auto 1fr; align-items: center; column-gap: var(--db-space-3);
  }
  .property-row > input[type="checkbox"] { justify-self: start; order: -1; }
  /* With a description the row has a third child, the help text; it spans under both. */
  .property-row--help:has(> input[type="checkbox"]) { row-gap: var(--db-space-1); }
  .property-row--help:has(> input[type="checkbox"]) > .property-help { grid-column: 1 / -1; }
  /* A note under a checkbox (Disabled while a rule decides instead) spans under both too, not in the box's column. */
  .property-row:has(> input[type="checkbox"]) > .field-note { grid-column: 1 / -1; }
  /* Required's rule in the Logic workspace's words, under the tick's name, Edit at its end: quiet text, the fields it reads in the ink. */
  .required-rule { grid-column: 2 / -1; display: flex; align-items: center; gap: var(--db-space-2); }
  .required-rule[hidden] { display: none; }
  .required-rule-says { flex: 1; min-width: 0; margin: 0; font-size: var(--db-text-sm); line-height: 1.4; color: var(--db-ink-muted); }
  .required-rule-says strong { font-weight: 600; color: var(--db-ink); }
  .required-rule-ticked { display: block; margin-top: var(--db-space-1); }
  .required-rule .btn { flex: none; }
  .locale-hint { margin: 0 0 var(--db-space-2); font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* The pointer line under a component's texts: coverage in words, then the way to Languages. */
  .translation-pointer { display: flex; flex-wrap: wrap; align-items: center; gap: var(--db-space-2); margin: var(--db-space-2) 0 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  .translation-pointer-text { flex: 1 1 auto; min-width: 0; }

  ${TREE_STYLES}

  .rules-note { margin: 0 0 var(--db-space-3); font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* A rule is a card, as on the Logic board: white, a card line, the studio's sheet corner. */
  .rule { border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg); margin-bottom: var(--db-space-2); background: var(--db-surface); }
  .rule > summary {
    cursor: pointer; list-style: none; min-block-size: 40px; padding: var(--db-space-2) var(--db-space-3); display: flex; align-items: center;
    gap: var(--db-space-2); font-size: var(--db-text-md); font-weight: 600; border-radius: var(--db-radius-lg);
  }
  .rule > summary:hover { background: var(--db-surface-hover); }
  .rule[open] > summary { border-end-start-radius: 0; border-end-end-radius: 0; }
  .rule > summary::-webkit-details-marker { display: none; }
  .rule-state {
    margin-inline-start: auto; font-weight: 500; font-size: var(--db-text-xs); white-space: nowrap;
    color: var(--db-ink-muted); background: var(--db-surface-sunken); border-radius: var(--db-radius-pill); padding: 0 var(--db-space-2);
  }
  .rule-state.on { color: var(--db-accent-text); background: var(--db-accent-soft); }
  .rule-body { padding: 0 var(--db-space-3) var(--db-space-3); display: grid; gap: var(--db-space-3); }
  .rule-desc { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* The head: the Off / Formula segmented control (the shared .seg look, in SHARED_PATTERN_STYLES) and the Runs control. */
  .rule-head { display: flex; align-items: center; justify-content: space-between; gap: var(--db-space-2); flex-wrap: wrap; }
  /* Where the rule runs: a select-looking button opening the four scopes, each with its consequence. */
  .rule-run { position: relative; }
  .rule-run > summary {
    list-style: none; cursor: pointer; display: inline-flex; align-items: center; gap: var(--db-space-1); min-block-size: 30px; padding: 0 var(--db-space-3);
    border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill); background: var(--db-surface);
    font-size: var(--db-text-sm); font-weight: 500; color: var(--db-ink); white-space: nowrap;
  }
  .rule-run > summary::-webkit-details-marker { display: none; }
  .rule-run > summary:hover { background: var(--db-surface-hover); }
  .rule-run > summary::after { content: ""; display: inline-block; width: 5px; height: 5px; margin-inline-start: 2px; border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor; transform: translateY(-2px) rotate(45deg); }
  .rule-run-menu {
    position: absolute; inset-inline-end: 0; top: calc(100% + 4px); z-index: var(--db-z-popover, 30); min-width: 300px; max-width: min(360px, 90vw);
    display: grid; gap: 2px; padding: var(--db-space-1); background: var(--db-surface); color: var(--db-ink);
    border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg); box-shadow: var(--db-shadow-overlay, 0 24px 48px -20px rgba(0,0,0,.45));
  }
  .rule-run-option {
    display: grid; gap: 2px; text-align: start; border: 0; background: transparent; border-radius: var(--db-radius-md); padding: var(--db-space-2) var(--db-space-3);
    font: inherit; font-size: var(--db-text-sm); color: var(--db-ink); cursor: pointer;
  }
  .rule-run-option:hover, .rule-run-option:focus-visible { background: var(--db-surface-hover); }
  .rule-run-option:focus-visible { outline: 2px solid var(--db-focus); outline-offset: -2px; }
  .rule-run-option[aria-checked="true"] { background: var(--db-surface-sunken); }
  .rule-run-option b { font-weight: 500; }
  .rule-run-option span { font-size: var(--db-text-xs); color: var(--db-ink-muted); }
  .rule-run-fixed {
    display: inline-flex; align-items: center; min-block-size: 26px; padding: 0 var(--db-space-2); border-radius: var(--db-radius-pill);
    background: var(--db-surface-sunken); color: var(--db-ink-muted); font-size: var(--db-text-xs); font-weight: 500; white-space: nowrap; cursor: help;
  }
  /* The formula box: the plain textarea first, the editor (formula-editor-styles.ts) swapped in over it when its chunk lands. */
  .rule-formula { display: grid; gap: var(--db-space-2); min-width: 0; }
  /* The shared textarea (SHARED_CONTROL_STYLES), at the formula's size. */
  .rule-formula-box { width: 100%; min-height: 44px; resize: vertical; font: inherit; font-size: var(--db-text-sm); line-height: 1.6; }
  .rule-formula-box[aria-invalid="true"] { border-color: var(--db-danger-line); }
  .rule-formula-box[hidden] { display: none; }
  .rule-try { display: flex; flex-wrap: wrap; gap: var(--db-space-1); align-items: center; font-size: var(--db-text-xs); color: var(--db-ink-muted); }
  .rule-reads { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 5px; margin: 0; font-size: var(--db-text-xs); color: var(--db-ink-muted); line-height: 24px; }
  .rule-reads-label { font-size: var(--db-text-xs); font-weight: 600; letter-spacing: .02em; color: var(--db-ink-muted); margin-inline-end: 2px; }
  /*
   * A field it reads is the shared .ref-chip, a value the same chip in the sunken well, a formula
   * to try the shared .try-chip. They keep the line's 11px: at 12px the Reads as line no longer
   * fits the inspector's column and its last words wrap under the chips.
   */
  .rule-reads .val { background: var(--db-surface-sunken); color: var(--db-ink); }
  .rule-reads > *, .rule-try > * { font-size: inherit; }
  .rule-links { margin: 0; display: flex; justify-content: flex-end; font-size: var(--db-text-xs); }
  .rule-warning { margin: 0; font-size: var(--db-text-sm); color: var(--db-warn); }
  .rule-editor-failed { margin: 0; display: flex; gap: var(--db-space-2); align-items: center; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* An expression property's JSON box (the inspector's expression control). */
  .rule-json { width: 100%; min-height: 108px; resize: vertical; font-family: var(--db-font-mono); font-size: var(--db-text-sm); }
  .rule-error { margin: 0; font-size: var(--db-text-sm); color: var(--db-danger); }
  .rule-hint { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
  /* The head's and the identity rows' groupings draw nothing of their own outside the floating drawer. */
  .inspector-top { display: contents; }
  /*
   * The floating drawer: the shell's inspector drawer sets data-floating
   * and draws no frame, and the panel is a stack of cards over the canvas. The head (name, filter,
   * tabs) is one card, each part of the body (the identity rows, a section, a rule, a note)
   * another, and Apply and Discard a card of their own after them. Still one panel with one
   * Apply: only the dressing moves. Every place is CSS: the column takes its
   * content's height up to the drawer's, its body scrolls, and the canvas under the gaps and
   * under a short column takes the pointer. Last, so it overrides the rules above.
   */
  :host([data-floating]) { pointer-events: none; }
  :host([data-floating]) .panel:not(.panel--stub) {
    height: auto; max-height: 100%; padding: 0; gap: var(--db-space-2);
    background: transparent; overflow: visible;
  }
  :host([data-floating]) .panel:not(.panel--stub) > * { pointer-events: auto; }
  :host([data-floating]) :is(.inspector-top, .inspector-footer, .inspector-body > *) {
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-xl); box-shadow: var(--db-shadow-card);
  }
  :host([data-floating]) .inspector-top { display: block; flex: none; padding: var(--db-space-3) var(--db-space-4); }
  :host([data-floating]) .inspector-top > :last-child { margin-bottom: 0; }
  /* With the tab list stepped aside for a search, the filter ends the head's card. */
  :host([data-floating]) .inspector-top:has(> .inspector-tabs[hidden]) > .inspector-filter { margin-bottom: 0; }
  /*
   * The body scrolls the cards. Its inline padding, given back by a margin, leaves the cards'
   * shadows room inside the scroller, which clips them; the cards still line up with the head's.
   */
  :host([data-floating]) .inspector-body {
    flex: 0 1 auto; display: flex; flex-direction: column; gap: var(--db-space-2);
    margin: 0 calc(-1 * var(--db-space-2)); padding: 0 var(--db-space-2) var(--db-space-3);
  }
  :host([data-floating]) .inspector-body > * { flex: none; margin: 0; padding: var(--db-space-3) var(--db-space-4); }
  :host([data-floating]) .inspector-body > .inspector-section { border-top: var(--db-border-w) solid var(--db-line-card); padding-block: 0; }
  :host([data-floating]) .inspector-section > summary { min-block-size: 44px; }
  /*
   * Each section is a card, so an open one's heading carries the card's top edge and corners: it
   * spans the card's border box, over the card's own top and side lines, and looks the same at
   * rest. Stuck, it is the top of the card, wherever the card has scrolled to. Its bottom margin
   * (given back to the rows under it) stops it a corner's height short of the card's bottom, so
   * the card's rounded foot shows as the next section pushes it away. The body's corners are cut
   * to the cards' at its top, so the card under a stuck heading shows nothing past its corners.
   */
  :host([data-floating]) .inspector-section[open] > summary {
    min-block-size: calc(44px + var(--db-border-w));
    margin: calc(-1 * var(--db-border-w)) calc(-1 * (var(--db-space-4) + var(--db-border-w))) var(--db-radius-xl);
    padding-inline: var(--db-space-4);
    border: var(--db-border-w) solid var(--db-line-card); border-bottom: 0;
    border-radius: var(--db-radius-xl) var(--db-radius-xl) 0 0;
  }
  :host([data-floating]) .inspector-section[open] > .inspector-section-body { margin-top: calc(-1 * var(--db-radius-xl)); }
  :host([data-floating]) .inspector-body:has(> .inspector-section[open]) {
    --corner: var(--db-radius-xl);
    mask-image:
      linear-gradient(#000, #000), linear-gradient(#000, #000),
      radial-gradient(circle at 100% 100%, #000 calc(var(--corner) - .5px), transparent var(--corner)),
      radial-gradient(circle at 0 100%, #000 calc(var(--corner) - .5px), transparent var(--corner));
    mask-position:
      0 var(--corner), calc(var(--db-space-2) + var(--corner)) 0,
      var(--db-space-2) 0, calc(100% - var(--db-space-2)) 0;
    mask-size:
      100% calc(100% - var(--corner)), calc(100% - 2 * (var(--db-space-2) + var(--corner))) var(--corner),
      var(--corner) var(--corner), var(--corner) var(--corner);
    mask-repeat: no-repeat;
  }
  /* A search's groups are cards like the sections, its help line a card that opens the cards under it. */
  :host([data-floating]) .inspector-body > :is(.inspector-found, .inspector-found-more) { border-top: var(--db-border-w) solid var(--db-line-card); padding-block: 0; }
  :host([data-floating]) .inspector-found-heading, :host([data-floating]) .inspector-found-more { min-block-size: 44px; }
  :host([data-floating]) .inspector-body > .inspector-found-more-body { display: contents; }
  :host([data-floating]) .inspector-body > .inspector-found-more-body[hidden] { display: none; }
  :host([data-floating]) .inspector-found-more-body > .inspector-found {
    flex: none; margin: 0; padding: 0 var(--db-space-4);
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-xl); box-shadow: var(--db-shadow-card);
  }
  :host([data-floating]) .inspector-body > .rule { padding: 0; border-radius: var(--db-radius-lg); }
  :host([data-floating]) .inspector-body > .drop-error { background: var(--db-danger-soft); border-color: var(--db-danger-line); }
  :host([data-floating]) .inspector-body > .inspector-about > .property-row:last-child { margin-bottom: 0; }
  :host([data-floating]) .inspector-section-body > :last-child { margin-bottom: var(--db-space-3); }
  /* The JSON is one card the body's whole height, the viewer edge to edge inside it. */
  :host([data-floating]) .inspector-body:has(> [data-json-view]) {
    flex: 1 1 auto; gap: 0; margin: 0; padding: 0; overflow: hidden;
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-xl); box-shadow: var(--db-shadow-card);
  }
  :host([data-floating]) .inspector-body:has(> [data-json-view]) > * { flex: 1 1 auto; padding: 0; border: 0; border-radius: 0; box-shadow: none; }
  :host([data-floating]) .inspector-body:has(> [data-json-view]) > [hidden] { display: none; }
  :host([data-floating]) .json-editor { border: 0; }
  :host([data-floating]) .inspector-body:has(> [data-json-view]) > .json-note,
  :host([data-floating]) .inspector-body:has(> [data-json-view]) > .json-error { flex: none; padding: 0; margin: var(--db-space-2) var(--db-space-4); }
  :host([data-floating]) .inspector-body:has(> [data-json-view]) > textarea.json-edit { padding: var(--db-space-3); }
  /* Apply and Discard: a card pinned under the cards, raised like the drawer it replaces. */
  :host([data-floating]) .inspector-footer {
    position: static; flex: none; margin: 0; padding: var(--db-space-3) var(--db-space-4);
    box-shadow: var(--db-shadow-overlay);
  }
${FORMULA_EDITOR_STYLES}
  /*
   * The phone sheet: the footer clears the home indicator through the
   * shell's safe-area token, and the tabs, buttons, menu rows and help toggles measure 44px
   * (the help chip keeps its 24px look and takes a 44px hit area).
   */
  :host([data-phone]) .inspector-footer { padding-bottom: calc(var(--db-space-3) + var(--db-safe-bottom, env(safe-area-inset-bottom, 0px))); }
  /* One row there (Delete is in the ⋯ menu): Not applied at its start, Discard and Apply at its end. */
  :host([data-phone]) .inspector-footer-row > [data-not-applied] { order: -1; }
  :host([data-phone]) .inspector-tab { min-block-size: var(--db-density-control-h, 44px); min-inline-size: var(--db-density-control-h, 44px); justify-content: center; }
  /* The 44px ⋯ gives back more of its height, so a row of its own (no filter drawn) stays close to its old height. */
  :host([data-phone]) .inspector-more-anchor { margin-block: calc(-1 * var(--db-space-3)); }
  /*
   * The sheet's handle row names the component there, so the ⋯ ends the filter's row, after "Show
   * set only", at the row's own height; the box gives up the room it would keep on a computer.
   */
  :host([data-phone]) .inspector-find-box > .inspector-more-anchor { margin-block: 0; margin-inline-start: 0; }
  :host([data-phone]) .inspector-find-box:has(> .inspector-more-anchor) input { flex-basis: 7rem; }
  /* The menu drops from the anchor's foot: no sliver of a button under the anchor left above it to press. */
  :host([data-phone]) .inspector-menu { top: 100%; }
  /* The ⋯ sits against the sheet's top edge there, which clips an outer ring: draw it inside the button. */
  :host([data-phone]) .inspector-more:focus-visible { outline-offset: -2px; }
  :host([data-phone]) .inspector-footer .btn, :host([data-phone]) .inspector-body .btn { min-block-size: var(--db-density-control-h, 44px); }
  /* The larger text editor's buttons and the panel's questions'. Not the options editor's: its parts already fill a small phone, and taller buttons are cut off at its foot. */
  :host([data-phone]) .db-confirm:not([data-options-kind]) .db-confirm-actions .btn { min-block-size: 44px; }
  :host([data-phone]) .menu-item, :host([data-phone]) .problem-summary { min-block-size: var(--db-density-control-h, 44px); }
  /* The filter's Clear: the same small word, in a 44px box that the status line is centred on. */
  :host([data-phone]) .inspector-find-line { align-items: center; }
  :host([data-phone]) .inspector-find-line[data-active] { margin-top: 0; }
  :host([data-phone]) .inspector-set-only { min-block-size: var(--db-density-control-h, 44px); }
  :host([data-phone]) .inspector-find-line .link-btn:not([hidden]) { display: inline-flex; align-items: center; justify-content: center; min-block-size: 44px; min-inline-size: 44px; }
  /* Hide, beside the line that says all help is shown: a 44px box too, the card's own padding giving back what it adds. */
  :host([data-phone]) .inspector-body > .inspector-all-help { align-items: center; padding-block: 0; }
  :host([data-phone]) .inspector-all-help .link-btn { display: inline-flex; align-items: center; justify-content: center; min-block-size: 44px; min-inline-size: 44px; }
  :host([data-phone]) .property-help-toggle { position: relative; }
  :host([data-phone]) .property-help-toggle::after { content: ""; position: absolute; inset: -10px; }
`;
