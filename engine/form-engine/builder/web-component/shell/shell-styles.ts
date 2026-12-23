/**
 * The shell's own stylesheet: the bar, the activity strip, the side column, the inspector, the
 * narrow and phone tiers and the dialogs the shell draws. Kept apart from the element because it
 * is long and only text; the element adopts it when it builds its DOM.
 */
import {
  CONFIRM_STYLES,
  FOCUS_AND_SELECT_STYLES,
  ICON_BUTTON_STYLES,
  PANEL_BOX_STYLES,
  SHARED_PATTERN_STYLES,
  TIP_STYLES
} from "../builder-shared.js";
import { PANEL_DRAWER_WIDTHS } from "./panel-memory.js";
import { studioTokenDeclarations, studioTokenRules } from "../shared/studio-tokens.js";
import { PHONE_SHELL_STYLES } from "./phone-styles.js";
import { SR_ONLY } from "../shared/sr-only.js";

export function wrapperStyles(): string {
  return `
    :host {
      display: block;
      /* Layout (the shell's own, never a theme's): the strip card's width and the inset every card keeps from the edges and each other. */
      --db-strip-w: 64px;
      --db-gap: 12px;
      --db-side-w: 240px;
      --db-props-w: 300px;
      /* The studio tokens (studio-tokens.ts), the same list every panel prints. */
${studioTokenDeclarations()}
      font-family: var(--db-font);
    }
${studioTokenRules()}
    * { box-sizing: border-box; }
    /* A panel with a wider default drawer (PANEL_DRAWER_WIDTHS); the wrap's inline width, once the author drags, outranks it. */
${Object.entries(PANEL_DRAWER_WIDTHS)
  .map(([id, width]) => `    .wrap[data-open-panel="${id}"] { --db-side-w: ${width}px; }`)
  .join("\n")}
    /* A finger has no keyboard to hint at: the shortcut badges go. */
    .wrap[data-pointer="coarse"] .file-item-key { display: none; }
    /*
     * The shell: one bar across the top, and below it a row — the activity strip,
     * the one side panel it opens, the canvas, the properties panel — every column as tall as
     * the shell. Nothing floats and nothing is measured from script: the columns are flex
     * items, the side panels docked, and the sheet keeps its own width inside the canvas
     * column (the form is authored at the width it is filled in at, whatever the furniture
     * around it takes), which scrolls sideways when the column is narrower than the sheet.
     *
     * The page layout pins the whole shell to the window below --db-shell-top, the height of
     * a host's own app bar; the contained layout fills the element's box instead (the host
     * sizes it). Both are the same flex column, so the two differ by one rule each.
     */
    .wrap {
      position: fixed;
      top: var(--db-shell-top, 0px); left: 0; right: 0; bottom: 0;
      display: flex; flex-direction: column;
      overflow: hidden;
      /* The studio backdrop: a flat grey under a dot grid, the cards floating over it. */
      background-color: var(--db-backdrop);
      background-image: radial-gradient(var(--db-backdrop-dot) 1px, transparent 1.4px);
      background-size: 22px 22px;
      color: var(--db-ink);
      /*
       * The size tiers follow the shell's own box, not the window: a contained
       * builder in a short host box is Short whatever the screen. Container queries, never script.
       */
      container: db-shell / size;
    }
    :host([layout="contained"]) {
      position: relative;
      display: block;
      height: 100%;
      min-height: 460px;
      overflow: hidden;
    }
    /* Focus that fell to the page rests here (fallen-focus.ts), on nothing in particular: no ring round the whole builder. */
    .wrap[data-focus-resting] { outline: none; }
    .wrap[data-layout="contained"] {
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
    }
    /*
     * Full window: the builder over the whole browser window, above the page it is
     * embedded in, whatever its layout. Fixed to the window, so an ancestor that makes itself
     * the containing block (a transform, a filter, contain) keeps it inside that box instead.
     */
    :host([full-window]) {
      position: fixed !important;
      inset: 0;
      z-index: 2147483000;
      height: auto; min-height: 0;
    }
    :host([full-window]) .wrap { top: 0; }

    /*
     * The bar. Three columns: the host's leading controls and undo/redo, the document tabs
     * centred, then the canvas's controls, a mode's own actions and the host's trailing
     * controls. The outer columns share the width equally around the tabs (minmax(0, 1fr)
     * rather than 1fr, so a crowded side wraps inside its own group instead of pushing the
     * tabs off centre), and the tabs take only what they need.
     */
    /*
     * Three columns: what is being edited (the document's name, then undo and redo), the
     * workspaces centred, and the actions at the end. The end keeps its one-row width
     * (max-content); the leading column gives way first, the document's name taking an
     * ellipsis, so the workspaces stay centred for as long as there is room. Where a page's
     * own controls still crowd the bar, the tabs scroll rather than run under either side.
     * On a narrow shell (data-narrow) the leading column takes what is left.
     */
    .bar {
      position: relative; z-index: 4;
      flex: none;
      display: grid; grid-template-columns: minmax(min-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
      align-items: center; column-gap: var(--db-space-2);
      /* Studio: the bar is a row of pills on the backdrop, not a band of its own. */
      background: transparent;
      padding: var(--db-gap) var(--db-gap) 0;
      /* The bar's tool size, one variable: its buttons and the host's leading controls (slotted, so they inherit it) read it, and the Short and touch tiers set it. */
      --db-bar-tool: 38px;
    }
    .bar-start, .bar-end {
      display: flex; align-items: center; gap: var(--db-space-2); flex-wrap: wrap; min-width: 0;
    }
    /* Undo and redo are one pill, after the document's name. */
    .bar-start { flex: none; }
    /* A mode's views switch is a pill of the same look, drawn by the shell: .bar-group. */
    .bar-start, .bar-group {
      gap: var(--db-space-half);
      padding: var(--db-space-1);
      background: var(--db-surface);
      border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-pill);
      box-shadow: var(--db-shadow-pill);
    }
    .bar-end { justify-content: flex-end; }
    .bar-group { display: flex; align-items: center; position: relative; min-width: 0; }
    /* Nothing on show in it (the views switch is hidden until a journey is open): no empty pill. */
    .bar-group:not(:has(> :not([hidden]))), .bar-group > [hidden], .bar-seg[hidden] { display: none; }
    /* On a phone the mode's worded actions join it in the menu drawer: the round button grows into a pill around its words. */
    .bar-group .bar-btn { width: auto; min-width: var(--db-bar-tool); padding: 0 var(--db-space-3); gap: var(--db-space-2); font-size: var(--db-text-base); white-space: nowrap; }
    .bar-group .bar-btn[data-builder-primary], .bar-group .bar-btn[data-builder-primary]:hover { background: var(--db-accent); color: var(--db-accent-ink); }
    /* A segmented child (data-segmented): its buttons are the workspace tabs' segments, aria-pressed the selected one. */
    .bar-seg { display: flex; align-items: center; gap: var(--db-space-half); }
    .bar-group .bar-seg .bar-btn { padding: 0 var(--db-space-4); color: var(--db-ink-muted); }
    .bar-group .bar-seg .bar-btn:hover { background: var(--db-surface-hover); color: var(--db-ink); }
    .bar-group .bar-seg .bar-btn[aria-pressed="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
    /* The leading column: the document's pill, then undo and redo, on one row; the name gives way. */
    .bar-lead { display: flex; align-items: center; gap: var(--db-space-2); flex-wrap: nowrap; min-width: 0; justify-self: start; max-width: 100%; }
    /* The workspaces: a pill of segments, the current one in the selected fill, at the bar's centre. */
    .workspaces { display: flex; align-items: center; min-width: 0; max-width: 100%; justify-self: center; }
    .workspace-tabs {
      max-width: 100%; overflow-x: auto; scrollbar-width: none;
      display: flex; align-items: center; gap: var(--db-space-half);
      padding: var(--db-space-1);
      background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-pill); box-shadow: var(--db-shadow-pill);
    }
    .workspace-tab {
      height: 38px; padding: 0 var(--db-space-4); border: 0; border-radius: var(--db-radius-pill);
      background: transparent; color: var(--db-ink-muted); font: inherit; font-size: var(--db-text-base); font-weight: 500; cursor: pointer;
      transition: background var(--db-motion-fast) var(--db-ease);
    }
    .workspace-tabs::-webkit-scrollbar { display: none; }
    .workspace-tab { flex: none; }
    .workspace-tab:hover { background: var(--db-surface-hover); color: var(--db-ink); }
    .workspace-tab[aria-selected="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
    .workspace-tab[hidden] { display: none; }
    /* A count of problems in the workspace: words in the tab's name, the danger chip on screen. */
    .workspace-count {
      display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-inline-start: var(--db-space-2); padding: 0 6px;
      border-radius: var(--db-radius-pill); background: var(--db-danger); color: var(--db-surface); font-size: var(--db-text-xs); font-weight: 600;
    }
    /* The Tests item's count: the same danger chip, at the item's top end corner. */
    .strip-btn[data-tests-panel-item] { position: relative; }
    .strip-count {
      position: absolute; inset-block-start: 0; inset-inline-end: 0; display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px;
      border-radius: var(--db-radius-pill); background: var(--db-danger); color: var(--db-surface); font-size: var(--db-text-xs); font-weight: 600; line-height: 1; pointer-events: none;
    }
    .strip-count::before { content: attr(data-count); }
    .workspace-menu {
      display: none; height: 40px; padding: 0 var(--db-space-3); font: inherit; font-size: var(--db-text-base); font-weight: 500;
      color: var(--db-ink); background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-pill); box-shadow: var(--db-shadow-pill); cursor: pointer;
    }
    /* A strip item another workspace owns, the shell's or a host's. */
    [data-out-of-workspace] { display: none !important; }
    .strip ::slotted([data-out-of-workspace]) { display: none !important; }
    /*
     * Narrow: the workspaces' menu and the end take what they need and the leading column the
     * rest, the document's name giving way first.
     */
    .wrap[data-narrow] .bar { grid-template-columns: minmax(0, 1fr) auto max-content; }
    /*
     * Crowded (bar-fold.ts measures it): a designer's bar and a page's own controls want more
     * than the bar has even with the workspaces folded. The leading column keeps what it cannot
     * give (Back, the name's least, undo and redo), the workspaces' menu its width, and the end's
     * controls wrap onto a second row rather than run over either.
     */
    .wrap .bar[data-bar-crowded] { grid-template-columns: minmax(min-content, 1fr) min-content minmax(0, max-content); }
    .bar-sep { width: var(--db-border-w, 1px); height: 22px; background: var(--db-line-divider); margin: 0 var(--db-space-1); }
    .bar-sep[hidden] { display: none; }
    /* An icon button on the bar: undo, redo, the show-hidden toggle, the tab menu, the add button. */
    .bar-btn {
      display: inline-flex; align-items: center; justify-content: center;
      /* Studio: a round, borderless button inside a pill. */
      width: var(--db-bar-tool); height: var(--db-bar-tool); padding: 0;
      border: 0; background: transparent; color: var(--db-ink-muted);
      border-radius: var(--db-radius-pill); font: inherit; font-size: var(--db-text-sm); font-weight: 500; cursor: pointer;
      transition: background var(--db-motion-fast) var(--db-ease);
    }
    .bar-btn:hover { background: var(--db-surface-hover); color: var(--db-ink); }
    /* Nothing to undo, nothing to redo: the button stays where it is, faded rather than gone. */
    .bar-btn:disabled { opacity: .4; cursor: default; }
    .bar-btn:disabled:hover { background: transparent; }
    .bar-btn svg, .glyph svg { width: var(--db-icon-size, 16px); height: var(--db-icon-size, 16px); }
    .bar-btn[aria-pressed="true"], .bar-btn[aria-expanded="true"] {
      background: var(--db-selected); color: var(--db-selected-ink);
    }
    .bar-btn[hidden] { display: none; }
    .bar-end > :last-child[data-tip]::after { left: auto; inset-inline-end: 0; transform: none; }
    /* The way back to an overview is words, not a glyph: as wide as they are, in ink. Not while the form is tried (Back to editing comes first). */
    .bar-btn.bar-back { width: auto; padding: 0 var(--db-space-3); color: var(--db-ink); font-size: var(--db-text-base); white-space: nowrap; }
    .wrap[data-trying] :is(.bar-back, [data-overview-back-sep]) { display: none; }
    /* Keyboard focus in the look's accent, the same ring the host-control sheet gives a host's bar controls. */
    /*
     * The file actions (New, Open, Download) lead the bar when the host supplies them, and a
     * refusal (a file that is not a form) shows beside them until dismissed or until the next
     * action succeeds. Its Dismiss is a bar button with a word on it: the box grows to fit.
     * The message keeps to one line, cut short with an ellipsis, so the bar keeps its height;
     * its title (and the alert, to a screen reader) carries the whole of it.
     */
    .file-actions { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    /* The file menu: the shared menu, dropping from the three-dot button's end edge as the document menu does from its start. */
    .file-menu, .document-menu { position: absolute; top: calc(100% + 4px); }
    .file-menu { inset-inline-end: 0; min-width: 200px; }
    .file-item[hidden], .file-sep[hidden] { display: none; }
    .file-item { white-space: nowrap; }
    .file-item .glyph { display: inline-flex; color: var(--db-ink-muted); }
    /* The Dark mode item carries a moon and a sun and shows one: the class's display must not beat the attribute. */
    .file-item .glyph[hidden] { display: none; }
    .file-item-label { flex: 1; }
    .file-item-key { font: inherit; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
    .file-item-key:empty { display: none; }
    .file-item:disabled, .file-item[aria-disabled="true"] { opacity: .6; cursor: progress; }
    .file-sep { height: var(--db-border-w); margin: 4px 6px; background: var(--db-line-divider); }
    .file-actions[hidden] { display: none; }
    /* Studio: a danger pill inside the leading pill — the error wash, its line, its ink. */
    .file-error {
      display: inline-flex; align-items: center; gap: var(--db-space-2); min-width: 0; max-width: 36em;
      min-height: 32px; padding-block: var(--db-space-half); padding-inline: var(--db-space-3) var(--db-space-half);
      border: var(--db-border-w) solid var(--db-danger-line);
      border-radius: var(--db-radius-pill);
      color: var(--db-danger);
      background: var(--db-danger-soft);
      font-size: var(--db-text-sm); font-weight: 500; line-height: 1.3;
    }
    .file-error[hidden] { display: none; }
    .file-error-message { min-width: 0; max-width: 42ch; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .bar-btn.file-error-dismiss {
      flex: none; width: auto; height: 28px;
      padding: 0 var(--db-space-3);
      color: var(--db-danger); font-size: var(--db-text-sm); font-weight: 600;
    }
    .bar-btn.file-error-dismiss:hover { background: var(--db-surface); color: var(--db-danger); }
    /* The base rules every panel prints: the focus ring and the drawn dropdown, for the View and Settings panels' own fields. */
${FOCUS_AND_SELECT_STYLES}
    /* The file actions' confirmation: the look of the panels' unsaved-changes prompt. */
${CONFIRM_STYLES}
    /* The shared patterns (builder-shared.ts), for the shell's own panels and the modes' overlays. */
${SHARED_PATTERN_STYLES}
${ICON_BUTTON_STYLES}
${TIP_STYLES}
    /* A glyph slot is never the hit target — the click belongs to the control around it. */
    .glyph { display: inline-flex; align-items: center; pointer-events: none; }
    .glyph svg { pointer-events: none; }
    /*
     * The locale switcher, in the Settings panel: its own element, whose native
     * select is exposed as part "select", drawn as the panel's other selects. A rule here
     * outranks the element's own (the outer tree wins), so it keeps a plain look elsewhere.
     */
    [data-locale-select] { display: flex; flex-direction: column; gap: var(--db-space-1); }
    /* With show-label the visible words name the select (the element draws a real label). */
    [data-locale-select]::part(label) { font-size: var(--db-text-md); font-weight: 500; }
    [data-locale-select]::part(select) {
      box-sizing: border-box; width: 100%; min-height: var(--db-control-h);
      margin: 0; padding: 0 var(--db-space-3);
      border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
      background-color: var(--db-surface); color: var(--db-ink);
      font: inherit; font-family: var(--db-font); font-size: var(--db-text-base);
      cursor: pointer;
      /* The builder's drawn arrow (FOCUS_AND_SELECT_STYLES), restated: that rule cannot reach into the element's own root. */
      -webkit-appearance: none; appearance: none;
      background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
      background-repeat: no-repeat; background-size: 5px 5px, 5px 5px;
      background-position: calc(100% - 17px) 50%, calc(100% - 12px) 50%;
      padding-inline-end: 32px; text-overflow: ellipsis;
    }
    [data-locale-select]:dir(rtl)::part(select) { background-position: 12px 50%, 17px 50%; }
    @media (forced-colors: active) {
      [data-locale-select]::part(select) { -webkit-appearance: auto; appearance: auto; background-image: none; }
    }
    [data-locale-select]::part(select):focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; }

    /*
     * The document on the page: its name and what kind of
     * document it is, the form, a journey or a PDF layout (the language menu is in Settings).
     * Switching between documents and adding one happen on the Journeys and PDF overviews; a document with
     * options of its own (a journey, a layout: rename, duplicate, order, default, delete) makes
     * the label the button that opens them.
     */
    .bar-doc { display: flex; align-items: center; gap: var(--db-space-2); min-width: 0; flex: 0 1 auto; }
    .documents {
      position: relative;
      display: flex; align-items: center;
      max-width: 100%; min-width: min(10rem, 100%);
      padding: var(--db-space-1);
      background: var(--db-surface);
      border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-pill);
      box-shadow: var(--db-shadow-pill);
    }
    .documents[hidden], .document-picker[hidden] { display: none; }
    .document-picker { position: relative; display: flex; min-width: 0; }
    .document-face {
      display: inline-flex; align-items: center; gap: var(--db-space-2); min-width: 0; max-width: 360px;
      height: 38px; border: 0; border-radius: var(--db-radius-pill);
      padding-block: 0; padding-inline: var(--db-space-4) var(--db-space-3);
      font: inherit; font-size: var(--db-text-base); line-height: 1.3;
      color: var(--db-ink); background: transparent; white-space: nowrap;
      /* Held inside the pill: when the centre column is short the chips and name give way, never spill under the actions pill beside it. */
      overflow: hidden;
    }
    button.document-face { cursor: pointer; }
    button.document-face:hover { background: var(--db-surface-hover); }
    button.document-face[aria-expanded="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
    .document-face[aria-busy="true"] { opacity: .6; cursor: progress; }
    .document-face-name { min-width: 6ch; flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
    /* What kind of document it is, and a word its mode puts beside it (Default, Conditional): small pills. */
    /* A chip too long for the room is cut with an ellipsis, never clipped bare; its title carries the whole word. */
    /* The chips give way before the name: on a crowded bar they shrink to their 3ch first. */
    .document-face-type, .document-face-badge {
      flex: 0 1000 auto; min-width: 3ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 var(--db-space-2); border-radius: var(--db-radius-pill);
      background: var(--db-surface-sunken); color: var(--db-ink-muted);
      font-size: var(--db-text-xs); font-weight: 500; line-height: 20px;
    }
    .document-face-badge { background: var(--db-accent-soft); color: var(--db-accent-text); }
    /* Tight (under about 1100px of the shell, data-bar-tight): the chips give way so the name stays legible. */
    .wrap[data-bar-tight] :is(.document-face-type, .document-face-badge) { display: none; }
    button.document-face[aria-expanded="true"] :is(.document-face-type, .document-face-badge) {
      background: color-mix(in oklab, var(--db-selected-ink) 22%, transparent); color: var(--db-selected-ink);
    }
    /* The caret is drawn, so the label's text stays the document's name and kind. */
    button.document-face::after {
      content: ""; flex: none; width: 6px; height: 6px; margin-block-end: 3px;
      border-block-end: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor;
      transform: rotate(45deg); opacity: .7;
    }
    /* A document being renamed: the label gives way to a box the same size. */
    .document-rename {
      width: 160px; height: 34px; border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-pill);
      padding: 0 var(--db-space-3); font: inherit; font-size: var(--db-text-base); font-weight: 600; color: var(--db-ink); background: var(--db-surface);
    }
    /* The document's menu (the shared menu): rename, duplicate, order, default, delete — for the document on the page. Under its caret, at the pill's end: the way back leads the pill. */
    .document-menu { inset-inline-end: 0; }
    .document-menu button[data-document-action="remove"] { color: var(--db-danger); }
    .document-menu > .note { min-inline-size: 260px; }

    /*
     * The row under the bar. The strip is a column of icons, one per panel; the side column
     * holds whichever panel is open (or nothing: the strip with no tab selected collapses it)
     * as a drawer over the canvas, and so does the properties panel on the right,
     * or its stub once folded; the canvas takes the whole width beside the strip and never
     * moves for either.
     */
    .body {
      flex: 1 1 auto; min-height: 0;
      display: flex; align-items: stretch;
      /* The side column is placed over the canvas from here (see .side). */
      position: relative;
    }
    /*
     * Studio: Add and the strip are one card floating at the start edge, Add over the strip's
     * items, as tall as they are; the column scrolls them when the shell is short.
     * It reaches 320px past them (its margin gives that back, the pointer passes through) over the drawer, for their tooltips.
     */
    .rails {
      flex: none; width: calc(var(--db-strip-w) + 328px); align-self: flex-start; min-height: 0;
      max-height: calc(100% - 2 * var(--db-gap) + 16px);
      margin-block: calc(var(--db-gap) - 8px) 0; margin-inline: calc(var(--db-gap) - 8px) -320px; padding-block: 8px; padding-inline: 8px 320px;
      display: flex; flex-direction: column; gap: var(--db-space-2);
      position: relative; z-index: 3; overflow-y: auto; scrollbar-width: none; pointer-events: none;
    }
    .rails > * { pointer-events: auto; }
    .add-rail[hidden] { display: none; }
    /* An overview opens no panel and adds nothing: the rails step aside and it takes the width. */
    .wrap[data-overview] .rails { display: none; }
    .strip, .add-rail {
      flex: none; width: 100%;
      display: flex; flex-direction: column; align-items: center; gap: var(--db-space-half);
      padding: 6px 0;
      background: var(--db-surface);
      border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-xl);
      box-shadow: var(--db-shadow-card);
    }
    /* Add heads the strip, in one card with it: a divider between, no gap. */
    .add-rail:not([hidden]) { padding-bottom: var(--db-space-1); border-bottom: 0; border-end-start-radius: 0; border-end-end-radius: 0; box-shadow: none; }
    .add-rail:not([hidden]) + .strip { margin-top: calc(-1 * var(--db-space-2)); padding-top: var(--db-space-2); border-top-color: transparent; border-start-start-radius: 0; border-start-end-radius: 0; }
    .add-rail:not([hidden]) + .strip::before {
      content: ""; display: block; width: 32px; height: var(--db-border-w); margin-bottom: var(--db-space-1); background: var(--db-line-divider);
    }
    /* An item: its glyph over its word, the word the name a pointer user reads (the tooltip has the whole title). */
    .strip-btn {
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
      width: calc(var(--db-strip-w) - 8px); min-height: 48px; padding: var(--db-space-1) 2px; flex: none;
      border: 0; border-radius: var(--db-radius-lg);
      background: transparent; color: var(--db-ink-muted); cursor: pointer;
      font: inherit;
      transition: background var(--db-motion-fast) var(--db-ease);
    }
    .strip-label {
      display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: var(--db-text-xs); font-weight: 500; line-height: 1.2;
    }
    .strip-btn:hover { background: var(--db-surface-hover); color: var(--db-ink); }
    .strip-btn[aria-selected="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
    .strip-btn[hidden] { display: none; }
    .strip-btn svg { width: var(--db-icon-size, 16px); height: var(--db-icon-size, 16px); pointer-events: none; }
    /* Add: its glyph in an accent circle and its word in the accent ink; open, the palette's selected fill. */
    .rail-more { color: var(--db-accent-text); }
    .rail-more > .glyph { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; background: var(--db-accent); color: var(--db-accent-ink); }
    .rail-more .strip-label { font-weight: 600; }
    .rail-more:hover { color: var(--db-accent-text); }
    .rail-more[aria-pressed="true"] { background: var(--db-selected); color: var(--db-selected-ink); }
    /* The item whose panel is open has no tip: it would lie over the panel's first row (Add's, over the filter). */
    .strip-btn:is([aria-pressed="true"], [aria-selected="true"])::after { display: none; }
    /* The strip's tab list, inside its card. */
    .strip-tabs { display: flex; flex-direction: column; align-items: center; gap: var(--db-space-half); }
    /*
     * The unsaved cue: a pill among the bar's end items, drawn by the shell from saveState.
     * A dot and its words in the warn ink, so the state is a word and a mark, not a hue alone:
     * a dot by itself said nothing until its tooltip was found.
     */
    .save-cue {
      display: inline-flex; align-items: center; gap: var(--db-space-2); flex: none;
      min-height: 28px; padding: 0 var(--db-space-3);
      background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill);
      color: var(--db-warn); font-size: var(--db-text-sm); font-weight: 500; white-space: nowrap; cursor: default;
    }
    .save-cue[hidden] { display: none; }
    .save-cue-short { display: none; }
    /* Under 1440px of shell the cue says it in one word; the whole phrase is still what is read. */
    @container db-shell (max-width: 1439px) {
      .save-cue-text { ${SR_ONLY} }
      .save-cue-short { display: inline; }
    }
    /*
     * Try it, on the bar: a pill on the backdrop like a host's, its glyph and word in the
     * accent, so it reads as an action beside the host's accent Save without competing with it.
     * Back to editing (pressed) takes the selected fill.
     */
    .bar-try {
      display: inline-flex; align-items: center; gap: var(--db-space-2); flex: none;
      height: var(--db-control-h); padding: 0 var(--db-space-4) 0 var(--db-space-3);
      border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-pill);
      background: var(--db-surface); box-shadow: var(--db-shadow-pill); color: var(--db-accent-text);
      font: inherit; font-size: var(--db-text-base); font-weight: 600; white-space: nowrap; cursor: pointer;
      transition: background var(--db-motion-fast) var(--db-ease);
    }
    .bar-try:hover { background: var(--db-surface-hover); }
    .bar-try[data-trying] { background: var(--db-selected); border-color: var(--db-selected); color: var(--db-selected-ink); }
    .bar-try[data-trying] [data-try-it-play], .bar-try:not([data-trying]) [data-try-it-back] { display: none; }
    .bar-try svg { flex: none; }
    .bar-try[hidden] { display: none; }
    /* Nothing to try here: on a desktop bar it keeps its place, unseen and out of reach, so the controls beside it never move on a switch. */
    .wrap:not([data-phone]) .bar-try[hidden] { display: inline-flex; visibility: hidden; }
    /* A mode's primary action (Preview PDF), just before Try it: the accent pill, worded. */
    .bar-end > .bar-btn[data-builder-primary] {
      width: auto; height: var(--db-control-h); padding: 0 var(--db-space-4);
      background: var(--db-accent); color: var(--db-accent-ink); font-size: var(--db-text-base); font-weight: 600;
      white-space: nowrap; box-shadow: var(--db-shadow-pill);
    }
    .bar-end > .bar-btn[data-builder-primary]:hover:not(:disabled) { background: var(--db-accent-hover); color: var(--db-accent-ink); }
    .bar-end > .bar-btn[data-builder-primary]:disabled { opacity: .5; }
    .save-cue-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
    .sr-only { ${SR_ONLY} }
    /* A host's own strip items sit with the launchers: the strip sizes them, and the builder's host-control sheet (BUILDER_HOST_CONTROL_STYLES) dresses them like .strip-btn unless a class of the host's does. */
    .strip ::slotted(*) { flex: none; }

    /*
     * The View panel: the canvas controls — how wide the sheet is previewed, which theme it
     * renders in, whether components a rule is hiding are shown. In the side column they can say what
     * they are, which icons with tooltips on the bar could not.
     *
     * It is the shell's own markup rather than an element of its own, so it takes the panel
     * box from the same constant the panel elements put in their shadow roots — without it
     * the column would show the canvas through where the panel should be.
     */
${PANEL_BOX_STYLES}
    /*
     * Studio: a card for the title, then a card per group of settings, each a label over a
     * white 40px box. Every setting here applies at once, so the panel has no Apply.
     */
    .view-row { display: flex; flex-direction: column; gap: var(--db-space-2); }
    .view-row[hidden] { display: none; }
    .view-label { font-size: var(--db-text-md); font-weight: 500; color: var(--db-ink); }
    .view-group, .settings-section { margin: 0; display: grid; gap: var(--db-space-2); }
    /* A section a left-out feature owns (Submitting in Try it) is not drawn: the display above would beat the attribute. */
    .view-group[hidden], .settings-section[hidden] { display: none; }
    .view-check { display: flex; align-items: center; gap: var(--db-space-2); min-block-size: 28px; font-size: var(--db-text-md); color: var(--db-ink); cursor: pointer; }
    .view-check input { margin: 0; inline-size: 24px; block-size: 24px; flex: none; accent-color: var(--db-selected); }
    .source-list { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--db-space-2); }
    .source-item { border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-md); padding: var(--db-space-2) var(--db-space-3); display: grid; gap: var(--db-space-2); }
    .source-head { display: flex; align-items: center; gap: var(--db-space-2); min-width: 0; }
    .source-id { font-family: var(--db-font-mono); font-size: var(--db-text-sm); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .source-state { flex: none; margin-inline-start: auto; padding: 0 var(--db-space-2); border-radius: var(--db-radius-pill); background: var(--db-surface-sunken); color: var(--db-ink-muted); font-size: var(--db-text-xs); font-weight: 500; line-height: 20px; }
    .source-state[data-state="simulated"] { background: var(--db-accent-soft); color: var(--db-accent-text); }
    .source-state[data-state="missing"] { background: var(--db-warn-soft); color: var(--db-warn); }
    .source-item textarea, .settings-section textarea {
      width: 100%; min-block-size: 96px; resize: vertical; box-sizing: border-box; padding: var(--db-space-2);
      border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
      background: var(--db-surface); color: var(--db-ink); font-family: var(--db-font-mono); font-size: var(--db-text-sm);
    }
    .source-actions { display: flex; flex-wrap: wrap; gap: var(--db-space-2); }
    .source-error { margin: 0; font-size: var(--db-text-sm); color: var(--db-danger); }
    .view-row :is(select, input) {
      width: 100%; min-height: var(--db-control-h);
      border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
      background-color: var(--db-surface); color: var(--db-ink); padding: 0 var(--db-space-3);
      font: inherit; font-size: var(--db-text-base);
    }
    .view-set { border: 0; margin: 0; padding: 0; display: grid; gap: var(--db-space-2); min-width: 0; }
    .view-set > legend { padding: 0; margin-bottom: var(--db-space-2); }
    .view-note { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); font-variant-numeric: tabular-nums; }
    .view-note[hidden] { display: none; }
    /*
     * The side column is a drawer over the canvas at every width: a panel opens,
     * widens and closes without the form moving under it. Absolute inside the body, beside
     * the strip, at the remembered width — capped so a slice of canvas always shows — drawn
     * on the surface with a divider and a shadow, under the bar's own popovers (z-index 3).
     * The canvas takes the whole width beside the strip; what the drawer covers, it covers.
     */
    /* Studio: an inset card beside the strip, the gap kept on every side (constant insets, no script geometry). */
    .side {
      position: absolute; top: var(--db-gap); bottom: var(--db-gap); left: calc(var(--db-strip-w) + 2 * var(--db-gap)); z-index: 2;
      width: min(var(--db-side-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)); min-width: 0;
      display: flex; flex-direction: column;
      padding: 0;
      background: var(--db-surface);
      border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-xl);
      box-shadow: var(--db-shadow-overlay);
      overflow: hidden;
    }
    /* Its grip rides the drawer's edge, straddling it as the inspector's straddles its column. */
    .resizer[data-resizer="side"] {
      position: absolute; top: var(--db-gap); bottom: var(--db-gap); margin: 0;
      left: calc(var(--db-strip-w) + 2 * var(--db-gap) + min(var(--db-side-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)) - 4px);
    }
    .wrap[data-side-collapsed] .side,
    .wrap[data-side-collapsed] .resizer[data-resizer="side"] { display: none; }
    /*
     * A floating panel (the Form panel, Header & footer) draws its own cards, as the
     * inspector does: the drawer is only their place, and the canvas takes the pointer under them.
     * A host's slotted panel is out of :has()'s reach, so the shell marks the drawer for it.
     */
    .side:is(:has(> [data-floating]:not([hidden])), [data-host-floating]) { background: transparent; border: none; border-radius: 0; box-shadow: none; overflow: visible; pointer-events: none; }
    .side > * { flex: 1 1 auto; min-height: 0; display: block; }
    .side > [hidden] { display: none; }
    /*
     * A host's panels come through a slot, which must not be a column of its own: display
     * contents lets each slotted panel be the flex item instead, sized like the shell's own.
     */
    .side > slot[name="panel"] { display: contents; }
    .side ::slotted([slot="panel"]) { flex: 1 1 auto; min-width: 0; min-height: 0; display: block; }
    /* A wrapper's forwarded slot (datum-form-builder) stays out of the layout: its panels are the items. */
    .side ::slotted(slot[slot="panel"]) { display: contents; }
    .side ::slotted([slot="panel"][hidden]) { display: none; }
    /*
     * Logic draws its surface where the canvas is, with its own editor in the inspector's place
     *: the canvas and the inspector drawer step aside while it is on.
     */
    .logic-host { flex: 1 1 auto; min-width: 0; min-height: 0; display: block; position: relative; isolation: isolate; }
    .logic-host[hidden] { display: none; }
    .wrap:is([data-workspace="logic"], [data-workspace="data"], [data-workspace="languages"], [data-workspace="print"], [data-overview]) datum-builder-canvas,
    .wrap:is([data-workspace="logic"], [data-workspace="data"], [data-workspace="languages"], [data-workspace="print"], [data-overview]) .body > datum-builder-properties,
    .wrap:is([data-workspace="logic"], [data-workspace="data"], [data-workspace="languages"], [data-workspace="print"], [data-overview]) .resizer[data-resizer="props"] { display: none; }
    .logic-state {
      margin: var(--db-gap); padding: var(--db-space-6); max-width: 520px;
      background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-xl);
      box-shadow: var(--db-shadow-card); display: grid; gap: var(--db-space-3); justify-items: start; pointer-events: auto;
    }
    .logic-state p { margin: 0; }
    datum-builder-canvas {
      flex: 1 1 auto; min-width: 0; min-height: 0; display: block;
      /*
       * Its own stacking context: the canvas layers its sheet grips, outlines and badges with
       * z-indexes of their own, and the drawer over it and the drawer's grip must
       * sit above all of them without out-numbering each one.
       */
      isolation: isolate;
    }
    /*
     * Inside the canvas, --db-side-w is how far the side drawer reaches over the canvas's
     * start edge: its width while open, nothing while folded. The canvas's content stays where
     * it is (what the drawer covers, it covers); only controls pinned to that edge read it, so
     * the drawer never hides them: the journey map's head and foot.
     */
    .wrap[data-side-collapsed] datum-builder-canvas { --db-side-w: 0px; }
    /* And --db-props-w how far the inspector reaches over its end edge: nothing while it is folded or has nothing to show. */
    .wrap[data-props-collapsed] datum-builder-canvas,
    .wrap[data-no-selection] datum-builder-canvas { --db-props-w: 0px; }
    /* Folded with a selection it is still its stub, one button wide: the canvas's bars keep clear of it. */
    .wrap[data-props-collapsed]:not([data-no-selection]) datum-builder-canvas { --db-props-w: 52px; }
    /*
     * The inspector is a drawer over the canvas too, on the right, at its
     * remembered width capped like the side column's. Scoped to .body: the Form panel is the
     * same element in .side, which sizes its own.
     */
    .body > datum-builder-properties {
      position: absolute; top: var(--db-gap); bottom: var(--db-gap); right: var(--db-gap); z-index: 2;
      width: min(var(--db-props-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)); min-width: 0;
      display: block;
      padding: 0;
      background: var(--db-surface);
      border: var(--db-border-w) solid var(--db-line-card);
      border-radius: var(--db-radius-xl);
      box-shadow: var(--db-shadow-overlay);
      overflow: hidden;
    }
    /* Above the drawer it straddles, which follows it in the markup; the bar (z-index 3, its own context) still wins. */
    .resizer[data-resizer="props"] {
      position: absolute; top: var(--db-gap); bottom: var(--db-gap); margin: 0; z-index: 3;
      right: calc(var(--db-gap) + min(var(--db-props-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)) - 4px);
    }
    /*
     * Floating (data-floating): the panel draws its parts as cards of their
     * own, so the drawer is only their place, with no frame, fill or clip of its own. The grip
     * keeps its place on the drawer's edge, its hairline shown only while it is hovered or held:
     * drawn the drawer's height, it would cross the canvas under a short column.
     */
    .body > datum-builder-properties[data-floating] {
      background: transparent; border: none; border-radius: 0; box-shadow: none; overflow: visible;
    }
    .resizer[data-resizer="props"]:not(:hover)::before { background: transparent; }
    .wrap[data-resizing] .resizer[data-resizer="props"]::before { background: var(--db-accent); }
    /* Folded, it is its stub: a rail of one button at the canvas's edge, with no drawer dressing. */
    .wrap[data-props-collapsed] .body > datum-builder-properties {
      width: auto; background: transparent; border: none; box-shadow: none;
    }
    .wrap[data-props-collapsed] .resizer[data-resizer="props"] { display: none; }
    /*
     * Nothing selected: the inspector has nothing to inspect, so its column and
     * its grip go and the canvas takes the width. Form-level settings live on the strip.
     */
    .wrap[data-no-selection] .body > datum-builder-properties,
    .wrap[data-no-selection] .resizer[data-resizer="props"],
    .wrap[data-trying] .body > datum-builder-properties,
    .wrap[data-trying] .resizer[data-resizer="props"] { display: none; }
    ::slotted(*), .slot { min-width: 0; }

    /*
     * Resize grips on the side panels' inner edges: a strip straddling the column boundary.
     * It draws a hairline of its own so the boundary reads as something you can take hold of
     * — invisible until hovered, it would be a control nobody finds, and a panel whose width
     * cannot be changed is a panel that has to hold everything at 240px.
     */
    .resizer {
      flex: none; width: 8px; margin: 0 -4px; z-index: 2;
      cursor: col-resize; background: transparent;
      display: flex; align-items: center; justify-content: center;
    }
    .resizer::before {
      content: ""; width: var(--db-border-w, 1px); height: 100%;
      background: var(--db-line-divider); transition: background var(--db-motion-fast) var(--db-ease), width var(--db-motion-fast) var(--db-ease);
    }
    .resizer:hover::before, .wrap[data-resizing] .resizer::before { width: 3px; background: var(--db-accent); }
    .wrap[data-resizing] { cursor: col-resize; user-select: none; }

    /*
     * Narrow: under 900px one drawer is up at a time (the shell folds the other),
     * the bar wraps, and the grips go, since there is no room to spend. Both columns are
     * drawers at every width, so nothing else is left to this rule.
     */
    .wrap[data-narrow] .resizer { display: none; }
    /*
     * A strip drawer open beside Logic, Data or Languages: the surface keeps clear of it, on
     * its left by the drawer's own width and gap, so no heading or row sits under it. Narrow
     * drawers are sheets over the surface, so they reserve nothing.
     */
    .wrap[data-drawer-open]:not([data-narrow]):is([data-workspace="logic"], [data-workspace="data"], [data-workspace="languages"], [data-workspace="print"]) .logic-host {
      margin-left: calc(2 * var(--db-gap) + min(var(--db-side-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)));
    }
    /*
     * Recording a test: the Tests drawer stays open beside Try it, and the tried form
     * keeps clear of it the same way, so the fields being answered are never under the drawer.
     * The canvas is then not covered at its start edge, so its pinned controls read no drawer;
     * the room is worked out on the wrap, where the drawer's width is still its own.
     */
    .wrap[data-trying][data-tests-recording][data-drawer-open]:not([data-narrow]) {
      --shell-recording-room: calc(2 * var(--db-gap) + min(var(--db-side-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)));
    }
    .wrap[data-trying][data-tests-recording][data-drawer-open]:not([data-narrow]) datum-builder-canvas {
      margin-left: var(--shell-recording-room);
      --db-side-w: 0px;
    }
    /*
     * The Journeys workspace's Step view: the step is filled from the drawer beside it (the
     * palette, Form fields) and worded in the inspector, so the canvas keeps clear of both, by
     * each drawer's reach (capped as the drawers are) and a gap, and the sheet centres in the room
     * left, narrower when it must be, as the tried form does beside Try it. Unlike the Form
     * workspace, the step moves when a drawer opens. The room is worked out on the
     * body, where the drawers' widths and the size tier's gap are their own; the canvas then has
     * no drawer over it, so its pinned controls read none. The map and the empty state (surfaces),
     * Try it, the narrow tier and the phone keep the shell's rule.
     */
    .wrap[data-workspace="journeys"]:not([data-surface]):not([data-overview]):not([data-trying]):not([data-narrow]):not([data-phone]) .body {
      --shell-step-start: 0px;
      --shell-step-end: calc(min(var(--db-props-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)) + var(--db-gap));
    }
    .wrap[data-workspace="journeys"][data-drawer-open]:not([data-surface]):not([data-overview]):not([data-trying]):not([data-narrow]):not([data-phone]) .body {
      --shell-step-start: calc(min(var(--db-side-w), calc(100% - var(--db-strip-w) - 3 * var(--db-gap) - 48px)) + var(--db-gap));
    }
    .wrap[data-workspace="journeys"][data-no-selection]:not([data-surface]):not([data-overview]):not([data-trying]):not([data-narrow]):not([data-phone]) .body { --shell-step-end: 0px; }
    .wrap[data-workspace="journeys"][data-props-collapsed]:not([data-no-selection]):not([data-surface]):not([data-overview]):not([data-trying]):not([data-narrow]):not([data-phone]) .body {
      --shell-step-end: calc(52px + var(--db-gap));
    }
    .wrap[data-workspace="journeys"]:not([data-surface]):not([data-overview]):not([data-trying]):not([data-narrow]):not([data-phone]) datum-builder-canvas {
      margin-inline: var(--shell-step-start, 0px) var(--shell-step-end, 0px);
      --db-side-w: 0px;
      --db-props-w: 0px;
    }
    /* The size tiers: last, so they override the rules above at equal weight. */
    /*
     * Short (under 720px of shell, e.g. a 640px demo box or a laptop's admin page): compact
     * density. Tighter insets, 34px controls (inherited by every panel through
     * --db-density-control-h), a slimmer strip.
     */
    @container db-shell (max-height: 719px) {
      .bar, .body { --db-gap: 8px; --db-density-control-h: 34px; --db-strip-w: 58px; }
      .bar { --db-bar-tool: 32px; }
      .document-face { height: 32px; }
      .strip-btn { min-height: 42px; gap: 2px; }
      .rail-more > .glyph { width: 24px; height: 24px; }
      .strip, .add-rail { padding: 4px 0; }
      .workspace-tab { height: 32px; padding: 0 var(--db-space-3); }
      .workspace-menu { height: 34px; }
    }
    /*
     * Under 1280px of shell the workspaces become a menu: the bar's centre column holds them
     * between the document's name and the actions, and seven tabs no longer fit beside both.
     */
    @container db-shell (max-width: 1279px) {
      .workspace-tabs { display: none; }
      .workspace-menu { display: block; }
    }
    /* Wider, the same when they do not fit beside a designer's bar or a page's controls (bar-fold.ts measures it). */
    .bar[data-tabs-folded] .workspace-tabs { display: none; }
    .bar[data-tabs-folded] .workspace-menu { display: block; }
    /* A coarse pointer (finger, pen) gets 44px targets everywhere (WCAG 2.5.5). */
    @media (pointer: coarse) {
      .bar, .body { --db-density-control-h: 44px; }
      .bar { --db-bar-tool: 44px; }
      .strip-btn { min-height: 52px; }
      .workspace-tab { height: 44px; }
      .document-face { height: 44px; }
    }
    /* The phone tier: last of all, over every tier above. */
${PHONE_SHELL_STYLES}
  `;
}
