/**
 * A box that grows with its text, for the settings a person writes a sentence in
 * (`long-text-model.ts`): one line tall when short, growing to four lines, then scrolling inside
 * itself. Nothing is measured. The box and a copy of its text share one grid cell; the copy is
 * drawn by the stylesheet from the cell's `data-grow-text`, which the markup carries and
 * {@link followGrowingText} keeps in step as the author types, and the cell is capped at four
 * lines. The copy is a pseudo-element, hidden: no Tab stop, nothing for a screen reader.
 *
 * The box is a `<textarea>` marked with its kind (`data-text-kind`), so the keys read the mark and
 * not the element: wrapping text keeps a one-line box's Enter and Escape, source text is a box of
 * several lines. The panel that draws it says what Enter does; the line breaks wrapping text
 * refuses are refused here.
 */
import type { LongTextKind } from "../../property-editor/long-text-model.js";
import { escapeHtml as esc } from "../../../render/core/escape-html.js";

/**
 * A growing box: `attrs` are the box's own attributes (its `data-prop`, id, description), `text`
 * its value. A line break in `text` is kept and shown. The newline after the opening tag is the
 * one the HTML parser drops, so a value that starts with a line break keeps it. `enterKeyHint`
 * names what Enter does on a phone's keyboard, for a panel whose Enter is its own.
 */
export function growingTextHtml(
  kind: LongTextKind,
  attrs: string,
  text: string,
  enterKeyHint: string = kind === "source" ? "enter" : "done"
): string {
  const source = kind === "source";
  return `<span class="grow-box${source ? " grow-box--source" : ""}" data-grow-text="${esc(text)}"><textarea ${attrs} data-text-kind="${kind}" rows="1" enterkeyhint="${esc(enterKeyHint)}"${
    source ? ' spellcheck="false" autocapitalize="off" autocomplete="off"' : ""
  }>\n${esc(text)}</textarea></span>`;
}

/** Whether `target` is a growing box of wrapping text, whose keys are a one-line box's. */
export function isWrappingText(target: EventTarget | null): target is HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement && target.dataset.textKind === "wrap";
}

/**
 * Whether `target` is a box that takes no line break of its own: wrapping text, or the larger
 * editor's box of a one-line setting (`line`).
 */
export function refusesLineBreaks(target: EventTarget | null): target is HTMLTextAreaElement {
  return isWrappingText(target) || (target instanceof HTMLTextAreaElement && target.dataset.textKind === "line");
}

/** Whether `target` is a growing box of source text, a box of several lines. */
export function isSourceText(target: EventTarget | null): target is HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement && target.dataset.textKind === "source";
}

/** Whether a `beforeinput` asks for a new line: Enter, Shift+Enter, or a phone keyboard's return. */
export function asksForLineBreak(event: Event): boolean {
  const type = (event as InputEvent).inputType;
  return type === "insertLineBreak" || type === "insertParagraph";
}

/** The growing box's copy takes the box's text, so the cell is as tall as the text. */
export function followGrowingText(box: HTMLTextAreaElement): void {
  const cell = box.parentElement;
  if (cell?.dataset.growText !== undefined && cell.dataset.growText !== box.value) {
    cell.dataset.growText = box.value;
  }
}

/**
 * Every growing box put back to the text it was painted with (a textarea's default value), its
 * copy with it. A repaint whose markup is the markup already on the page writes nothing, so a box
 * typed in since would otherwise keep showing what was typed.
 */
export function syncGrowingTextToPainted(root: ParentNode): void {
  for (const box of root.querySelectorAll<HTMLTextAreaElement>("textarea[data-text-kind]")) {
    if (box.value !== box.defaultValue) {
      box.value = box.defaultValue;
    }
    followGrowingText(box);
  }
}

/**
 * A paste into a box that takes no line break: each run of line breaks in it becomes one space, and
 * the box reports the edit as typing does. Line breaks at the end of a paste into a one-line
 * setting's larger box are dropped instead, as the browser drops them from a one-line box's (a
 * space after a pasted pattern would be part of the pattern). Answers whether it was such a paste;
 * one of a single line, any paste into source text, and any into a read-only box, is left to the
 * browser.
 *
 * The text goes in as the browser's own typing (`insertText`), so the box's undo steps back over
 * the paste and over what was typed before it; setting the text by script would empty that undo.
 * Where the browser has no such command, the text is set and the edit reported by hand.
 */
export function pasteOnOneLine(event: Event): boolean {
  const box = event.target;
  if (!refusesLineBreaks(box) || box.readOnly) {
    return false;
  }
  const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
  if (!/[\r\n]/.test(text)) {
    return false;
  }
  event.preventDefault();
  const pasted = box.dataset.textKind === "line" ? text.replace(/[\r\n]+$/, "") : text;
  const oneLine = pasted.replace(/(?:\r\n|\r|\n)+/g, " ");
  const doc = box.ownerDocument;
  if (typeof doc.execCommand === "function" && doc.execCommand("insertText", false, oneLine)) {
    return true;
  }
  box.setRangeText(oneLine, box.selectionStart, box.selectionEnd, "end");
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  return true;
}

/**
 * The growing box's look, for every root that draws one (the inspector and the Print workspace's
 * card). One line is the height of a one-line box beside it; four lines is the cap, past which the
 * box scrolls. The box and its copy share the cell and every measure that sets how text wraps.
 */
export const GROWING_TEXT_STYLES = `
  .grow-box {
    --grow-line: 20px;
    --grow-pad: calc((var(--db-control-h) - var(--grow-line) - 2 * var(--db-border-w)) / 2);
    --grow-max: calc(4 * var(--grow-line) + 2 * var(--grow-pad) + 2 * var(--db-border-w));
    display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0;
  }
  .grow-box > textarea[data-text-kind], .grow-box::after {
    grid-area: 1 / 1; box-sizing: border-box; inline-size: 100%; max-inline-size: 100%; margin: 0;
    min-block-size: var(--db-control-h); max-block-size: var(--grow-max);
    padding: var(--grow-pad) var(--db-space-3);
    border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
    font-family: var(--db-font, inherit); font-size: var(--db-text-base); line-height: var(--grow-line);
    white-space: pre-wrap; overflow-wrap: break-word; tab-size: 2;
  }
  .grow-box > textarea[data-text-kind] {
    resize: none; overflow-y: auto; background: var(--db-surface); color: var(--db-ink);
  }
  .grow-box::after { content: attr(data-grow-text) " "; visibility: hidden; overflow: hidden; }
  .grow-box--source > textarea[data-text-kind], .grow-box--source::after {
    font-family: var(--db-font-mono); font-size: var(--db-text-sm);
  }
  .grow-box > textarea[aria-invalid="true"] { border-color: var(--db-danger); }`;
