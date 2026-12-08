/**
 * Keeping focus, and a text box's caret, across a repaint. A surface or panel that writes its
 * markup again takes a snapshot of the focused control first, finds the control again in the new
 * markup and puts focus and caret back. How a control is found differs per site on purpose (each
 * names its own attributes), so the finding is the caller's: a selector, or a key computed from
 * the element. The capturing and the restoring are here, once.
 */
import { attrSelector } from "./selectors.js";

/** The focused control, to be found again after a repaint by a selector. */
export interface FocusSnapshot {
  /** Finds the control again in the new markup. */
  selector: string;
  start: number | null;
  end: number | null;
  /** The text as typed, for a site that restores it. */
  value?: string;
}

/** What a capture keeps besides the control's handle. */
export interface FocusCaptureOptions {
  /** Whether the focused control's caret is kept; none is by default. */
  caret?: (active: HTMLElement) => boolean;
  /** The text as typed, for a site that writes it back before focusing; `undefined` keeps none. */
  value?: (active: HTMLElement) => string | undefined;
}

/** A caret test for an `<input>` of one of `types` (`""` for one with no `type`). */
export function inputOfType(...types: readonly string[]): (active: HTMLElement) => boolean {
  return (active) => active instanceof HTMLInputElement && types.includes(active.type);
}

/** The focused element's snapshot, or `undefined` when nothing is focused or `selectorOf` has no handle on it. */
export function captureFocusSnapshot(
  root: DocumentOrShadowRoot,
  selectorOf: (active: HTMLElement) => string | undefined,
  options: FocusCaptureOptions = {}
): FocusSnapshot | undefined {
  const active = root.activeElement as HTMLElement | null;
  if (!active) {
    return undefined;
  }
  const selector = selectorOf(active);
  if (selector === undefined) {
    return undefined;
  }
  const [start, end] = options.caret?.(active) ? caretOf(active) : [null, null];
  const value = options.value?.(active);
  return { selector, start, end, ...(value !== undefined ? { value } : {}) };
}

/**
 * Focuses what `snapshot.selector` finds under `root` and puts the caret back (and, first, the
 * text as typed when the snapshot holds it); returns the control. Never throws: a selector the new
 * markup cannot parse or match leaves focus where the browser put it, and not every input type
 * has a selection range. `leaveFocused`: a control that has focus already is left as it is,
 * caret included.
 */
export function restoreFocusSnapshot(
  root: ParentNode,
  snapshot: FocusSnapshot | undefined,
  options: { leaveFocused?: boolean } = {}
): HTMLElement | undefined {
  if (!snapshot) {
    return undefined;
  }
  let target: HTMLElement | null;
  try {
    target = root.querySelector<HTMLElement>(snapshot.selector);
  } catch {
    return undefined;
  }
  if (!target) {
    return undefined;
  }
  if (options.leaveFocused && (target.getRootNode() as Partial<DocumentOrShadowRoot>).activeElement === target) {
    return target;
  }
  if (snapshot.value !== undefined && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    target.value = snapshot.value;
  }
  focusWithCaret(target, snapshot.start, snapshot.end);
  return target;
}

/**
 * A selector for `element` from its own attributes whose names pass `accepts`: the first such
 * attribute, or every one (`every`), each as `[name]` when it is empty and `[name="value"]`
 * otherwise. `valueFor`: input types (a radio, a checkbox) whose `value` is added as
 * `[value="…"]`, since several boxes share the other attributes. `undefined` when no attribute
 * passes.
 */
export function attributesSelector(
  element: Element,
  accepts: (name: string) => boolean,
  options: { every?: boolean; valueFor?: readonly string[] } = {}
): string | undefined {
  const names = element.getAttributeNames().filter(accepts);
  if (names.length === 0) {
    return undefined;
  }
  const parts = (options.every ? names : names.slice(0, 1)).map((name) => {
    const value = element.getAttribute(name);
    return value ? attrSelector(name, value) : `[${name}]`;
  });
  const suffix =
    element instanceof HTMLInputElement && options.valueFor?.includes(element.type)
      ? attrSelector("value", element.value)
      : "";
  return `${parts.join("")}${suffix}`;
}

// --- found by key ---------------------------------------------------------------------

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
function caretOf(element: HTMLElement): [number | null, number | null] {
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
