/**
 * Keeping the inspector's focus across a repaint. Every property and rule edit repaints the panel,
 * so the focused control is addressed by its data attributes before the paint and found again
 * after it, with its caret, or put back itself where it cannot report one (a number box).
 * Functions of the panel's shadow root: they keep no state of their own.
 */
import { numberBoxValue } from "./inspector-shared.js";
import { findByFocusKey, focusWithCaret, keyedFocusOf, type KeyedFocus } from "../shared/focus-key.js";
import { syncGrowingTextToPainted } from "../shared/growing-text.js";
import { syncOpenLarger } from "./inspector-open-larger.js";
import { syncChoicesToPainted } from "../shared/inspector-fields.js";

/**
 * Addresses the focused control across a panel repaint (see `captureFocus`). Every property
 * and rule edit repaints the whole panel, which would otherwise drop focus after a single
 * character and make a text box impossible to type into.
 */
export interface FocusedControl extends KeyedFocus {
  /**
   * The live control itself, kept when it cannot report its caret — a `type="number"` box has
   * no selection API — so the repaint can put it back in place of its fresh copy instead of
   * focusing that copy with the caret at the start. Its `value` is also the text as typed:
   * a `1.` or a cleared box, which the number in the draft would have redrawn as `1` or `0`.
   */
  live?: HTMLInputElement;
}

/**
 * The dataset attributes that together address one control. Matching walks the rendered
 * elements and compares these rather than building an attribute selector: property paths and
 * locale codes would need escaping, and `CSS.escape` is not available in every DOM
 * implementation the panels run under (jsdom, notably).
 */
const FOCUS_KEY_ATTRIBUTES = [
  "prop",
  "rule",
  // A mode's root choice: it commits and the panel repaints under it.
  "modeChoice",
  // The Logic tab's controls: the formula box (while it is the plain textarea), the Off /
  // Formula pills, the Runs options, the "Try one" chips and the editor's Retry.
  "ruleFormula",
  "ruleMode",
  "ruleRun",
  "ruleTry",
  "ruleEditorRetry",
  "propertyFilter",
  // The tabs and Delete, so a repaint a press on one caused keeps focus on it.
  "inspectorTab",
  "inspectorDelete",
  // The Values section's row selects, its Show all and its Match by order button.
  "valueMapRow",
  "valueMapAll",
  "valueMapOrder",
  "valueMapStale",
  // The options editor's cells and add-row inputs.
  "optionRow",
  "optionPart",
  "optionsNew",
  "optionsMove",
  "optionsRemove",
  // The button that opens the larger text editor, and that editor's box.
  "openLarger",
  "textEditorBox",
  // The form-level Identity section's boxes (form id, version, schema version).
  "identityField",
  // The Formulas section's policy select.
  "formulaErrors",
  // The Browser assistants section's select.
  "agentTools",
  // Another mode's row on the Form panel ("Opens as"), whose choice can repaint the panel at once.
  "rootSetting",
  // The Style tab's choices: a look's radio keeps focus when a change repaints the tab, so the arrow keys carry on.
  "styleOption",
  "styleGroupClear",
  // The footer's problem count and the list it opens, so a repaint keeps focus on them.
  "inspectorProblems",
  "problemGo",
  "inspectorSave",
  // The JSON view's box while it is the plain textarea (before the editor loads, or if it never does).
  "jsonEdit"
] as const;

function focusKeyFor(element: HTMLElement): string | undefined {
  // `name=value` pairs for the attributes that are present, rather than a fixed-width row with
  // a filler for the absent ones: an absent attribute and an empty one then stay distinct
  // without needing a sentinel value no attribute may hold.
  const parts = FOCUS_KEY_ATTRIBUTES.filter((name) => element.dataset[name] !== undefined).map(
    (name) => `${name}=${element.dataset[name]}`
  );
  return parts.length > 0 ? parts.join("|") : undefined;
}

/** The inspector's text boxes, whose caret is kept: a textarea, or an input of type `text`, `search` (the filter box) or none. */
function hasCaret(element: HTMLElement): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement &&
      (element.type === "text" || element.type === "search" || element.type === ""))
  );
}

/** The focused control: {@link focusOf} it, with the live number box itself (see {@link FocusedControl.live}). */
export function captureFocus(root: ShadowRoot): FocusedControl | undefined {
  const active = root.activeElement as HTMLElement | null;
  const focus = focusOf(active);
  return focus && active instanceof HTMLInputElement && active.type === "number" ? { ...focus, live: active } : focus;
}

/** Where `element` is, to be found again after a repaint: its key and caret, never the element itself. */
export function focusOf(element: HTMLElement | null): FocusedControl | undefined {
  return keyedFocusOf(element, focusKeyFor, hasCaret);
}

/**
 * Puts the live number box back where the repaint drew its copy, so the caret stays where
 * the author left it (see {@link FocusedControl.live}). Only while the draft still says what
 * the box says: after Escape reverts the draft, the fresh copy's value is the one to show.
 * The copy's attributes come across — bounds, help ids, anything the repaint recomputed.
 */
function keepLiveControl(live: HTMLInputElement, fresh: HTMLElement): HTMLElement {
  if (!(fresh instanceof HTMLInputElement) || fresh.type !== live.type) {
    return fresh;
  }
  // Text the draft cannot hold (a cleared box, "0.", "1e": numberBoxValue drafts nothing) is the
  // author mid-typing, so the live box stays; otherwise it stays only while the draft agrees.
  if (numberBoxValue(live.value) !== undefined && Number(fresh.value) !== Number(live.value)) {
    return fresh;
  }
  for (const { name } of [...live.attributes]) {
    if (!fresh.hasAttribute(name)) {
      live.removeAttribute(name);
    }
  }
  for (const { name, value } of [...fresh.attributes]) {
    live.setAttribute(name, value);
  }
  fresh.replaceWith(live);
  return live;
}

/**
 * After a discard, writes the painted value into any kept live text or number box that still
 * shows typed text. A keystroke paints nothing (liveBoxWrite), so the revert repaints markup
 * equal to the current markup, writeMarkup skips the DOM, and the box would keep lying. The
 * node is never replaced; the markup's value attribute is the painted value (a growing box's, its
 * default value, and its hidden copy goes back with it). The Open larger button under a box goes
 * back with its text, and a select to the choice it was painted with, with the line that says what
 * that choice does.
 */
export function syncBoxesToPainted(root: ShadowRoot): void {
  syncGrowingTextToPainted(root);
  for (const box of root.querySelectorAll<HTMLInputElement>("input[data-prop]")) {
    if (box.type !== "number" && box.type !== "text" && box.type !== "") {
      continue;
    }
    const painted = box.getAttribute("value") ?? "";
    if (box.value !== painted) {
      box.value = painted;
    }
  }
  syncOpenLarger(root);
  syncChoicesToPainted(root);
}

export function restoreFocus(root: ShadowRoot, snapshot: FocusedControl | undefined): void {
  if (!snapshot) {
    return;
  }
  let next = findByFocusKey(root, snapshot.key, focusKeyFor);
  // "Remove stale entries" is drawn only while there are stale entries: pressed, it is gone, and
  // focus goes to the Values section's next control rather than to nothing.
  if (!next && snapshot.key.startsWith("valueMapStale=")) {
    const path = snapshot.key.slice("valueMapStale=".length);
    const section = [...root.querySelectorAll<HTMLElement>("[data-value-map]")].find(
      (element) => element.dataset.valueMap === path
    );
    next = section?.querySelector<HTMLElement>("[data-value-map-order], [data-value-map-row]") ?? undefined;
  }
  if (!next) {
    return;
  }
  if (snapshot.live) {
    next = keepLiveControl(snapshot.live, next);
  }
  focusWithCaret(next, snapshot.start, snapshot.end);
}
