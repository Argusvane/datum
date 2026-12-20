/**
 * The settings a person writes a sentence or more in, by property path: the panel draws each as
 * a box that grows with its text instead of a one-line box. Two kinds, and the difference is in
 * the keys:
 *
 * - `wrap`: text the form shows as running prose (a description, a tooltip, a note). The box
 *   wraps, but it keeps a one-line box's keys: Enter applies and Escape asks, a line break cannot
 *   be typed, and a pasted one becomes a space. One already stored is kept and shown.
 * - `source`: text whose lines mean something (an HTML block's markup). Monospace, and a box of
 *   several lines: Enter is a new line and Escape discards nothing.
 *
 * Only these; a label, a title, a button's or tab's label, a prefix, a suffix, a placeholder and a
 * row heading stay one line.
 */
export type LongTextKind = "wrap" | "source";

/** Every long text by its property path, on whichever type declares it. */
export const LONG_TEXT_KINDS: Readonly<Record<string, LongTextKind>> = {
  description: "wrap",
  tooltip: "wrap",
  "print.note": "wrap",
  emptyText: "wrap",
  patternMessage: "wrap",
  alt: "wrap",
  content: "source"
};

/** The kind of box the setting at `propertyPath` is drawn as, or `undefined` for a one-line box. */
export function longTextKind(propertyPath: string): LongTextKind | undefined {
  return Object.prototype.hasOwnProperty.call(LONG_TEXT_KINDS, propertyPath)
    ? LONG_TEXT_KINDS[propertyPath]
    : undefined;
}

/**
 * How long a text gets before the panel offers its larger editor ("Open larger"), in characters.
 * At the panel's 300px a box's four lines hold about 125 to 150 characters and a one-line box about
 * 34, so a text with the button is one its box cannot show whole.
 */
export const LARGER_WRAP_LENGTH = 160;
export const LARGER_LINE_LENGTH = 40;

/**
 * What the larger editor edits: a long text of its kind, or `line`, the text of a setting drawn as
 * a one-line box, which holds no line break of its own.
 */
export type LargerTextKind = LongTextKind | "line";

/**
 * The kind of text the larger editor opens for a setting drawn by `control`: a long text, or any
 * plain one-line `text` setting (Pattern, an image's URL, CSS classes). `undefined` for a setting it
 * is never offered on: a label, a title, a placeholder, or a control that is no text box.
 */
export function largerTextKind(propertyPath: string, control: string): LargerTextKind | undefined {
  if (control === "localized-text") {
    return longTextKind(propertyPath);
  }
  return control === "text" ? "line" : undefined;
}

/** Whether the larger editor is offered on a text of `length` characters: always on source text. */
export function offersLarger(kind: LargerTextKind, length: number): boolean {
  return kind === "source" || length > (kind === "wrap" ? LARGER_WRAP_LENGTH : LARGER_LINE_LENGTH);
}

/** Whether the larger editor shows the setting in a fixed-width font: source text, and a regular expression. */
export function isCodeText(propertyPath: string, kind: LargerTextKind): boolean {
  return kind === "source" || propertyPath === "pattern";
}
