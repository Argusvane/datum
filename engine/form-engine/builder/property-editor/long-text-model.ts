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
