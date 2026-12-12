/**
 * Keeping focus, and a text box's caret, across a repaint, for a site that finds the control again
 * by a key computed from its attributes rather than by a selector. Also the caret reading and
 * writing that the selector-based snapshot (`focus-snapshot.ts`) builds on. Kept apart from that
 * module so the docked panels, which only find by key, do not carry the selector-based half.
 */

/**
 * The focused control addressed by a key computed from its attributes rather than a selector:
 * matching then compares keys over the drawn controls, and no value needs quoting for a selector.
 */
export interface KeyedFocus {
  key: string;
  start: number | null;
  end: number | null;
}

/** Where `element` is, to be found again by `keyOf` after a repaint; `undefined` when it has no key. */
export function keyedFocusOf(
  element: HTMLElement | null,
  keyOf: (element: HTMLElement) => string | undefined,
  caret: (element: HTMLElement) => boolean
): KeyedFocus | undefined {
  if (!element) {
    return undefined;
  }
  const key = keyOf(element);
  if (key === undefined) {
    return undefined;
  }
  const [start, end] = caret(element) ? caretOf(element) : [null, null];
  return { key, start, end };
}

/** The first control under `root` whose key is `key`. */
export function findByFocusKey(
  root: ParentNode,
  key: string,
  keyOf: (element: HTMLElement) => string | undefined
): HTMLElement | undefined {
  for (const candidate of root.querySelectorAll<HTMLElement>("input, select, textarea, button")) {
    if (keyOf(candidate) === key) {
      return candidate;
    }
  }
  return undefined;
}

/** Whether focus is on `element` or inside it, as its own document or shadow root sees it. */
export function holdsFocus(element: Element): boolean {
  const active = (element.getRootNode() as Document | ShadowRoot).activeElement;
  return active !== null && element.contains(active);
}

/** Focuses `element` and, for a text box, puts the caret at `start`..`end` when `start` is known. */
export function focusWithCaret(element: HTMLElement, start: number | null, end: number | null): void {
  element.focus();
  if (start !== null && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    try {
      element.setSelectionRange(start, end ?? start);
    } catch {
      // Not every input type supports a selection range.
    }
  }
}

/** A text box's selection; `[null, null]` for anything else, or a box that cannot report one. */
export function caretOf(element: HTMLElement): [number | null, number | null] {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    return [null, null];
  }
  try {
    return [element.selectionStart, element.selectionEnd];
  } catch {
    // An older DOM throws for an input type with no selection.
    return [null, null];
  }
}
