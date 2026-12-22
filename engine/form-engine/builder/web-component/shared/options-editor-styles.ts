import { MODAL_H, MODAL_INSET, MODAL_W } from "./modal-place.js";

/**
 * The rules of the inspector's dialogs (the options and messages editor and the larger text
 * editor), on top of `CONFIRM_STYLES` (the `.db-confirm` base and `.btn`). Part of the dialogs'
 * lazy chunk (panels/inspector-dialogs.ts): the inspector adds them to its root's rules once the
 * chunk is in, at the place they always held, after `OPTIONS_ROW_STYLES`.
 */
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
