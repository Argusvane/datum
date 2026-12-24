/**
 * The inspector's keys: Enter applies, Escape asks to discard — the panel is a form, and reaching
 * for the mouse to commit a one-word label edit is the kind of friction that makes an editor
 * tiring to use. Before those two, whatever else is up or has focus may claim the key: an input
 * method, the ⋯ menu, a dialog it opened, a box of several lines, a prompt, the filter box, a
 * button, a section heading. The inspector calls `bindKeys` where it binds its other listeners,
 * handing itself over as an {@link InspectorInternals}.
 */
import { composingKey } from "../../composing-key.js";
import { rovingIndex, selectListOpen } from "../shared/menu-keys.js";
import { escapeMayAsk } from "../shared/discard-question.js";
import { asksForLineBreak, isWrappingText, refusesLineBreaks } from "../shared/growing-text.js";
import { loadedDialogs } from "./inspector-dialogs-loader.js";
import { onPhone } from "./inspector-problems.js";
import type { InspectorInternals } from "./inspector-shared.js";

/**
 * One claim on a key pressed in the panel: whether the key is its own, acted on or left to the
 * browser. The first claim that takes a key ends it; a claim that does not take it does nothing.
 */
type KeyClaim = (panel: InspectorInternals, event: KeyboardEvent) => boolean;

/** The element the key was pressed on, read as loosely as a dispatched event allows. */
function targetOf(event: KeyboardEvent): Partial<HTMLElement> | null {
  return event.target as Partial<HTMLElement> | null;
}

/** An input method's own Enter and Escape: a half-typed word is neither applied nor thrown away. */
function composition(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  return composingKey(event);
}

/**
 * The ⋯ menu's keys. Open, it takes Escape wherever focus is: it closes, focus back on its button,
 * the draft untouched. On the button or an item, Tab closes it and moves on as the browser moves
 * it, and the arrows, Home and End walk the items; a box's own arrows stay the box's. Down or Up on
 * the button opens the menu at its first or last item.
 */
function moreMenu(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const target = targetOf(event);
  const onButton = Boolean(target?.closest?.("[data-inspector-more]"));
  if (!panel.inspectorMenuOpen) {
    if (!onButton || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) {
      return false;
    }
    event.preventDefault();
    panel.toggleInspectorMenu(event.key === "ArrowDown" ? "first" : "last");
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    panel.inspectorMenuOpen = false;
    panel.syncInspectorMenu();
    panel.root.querySelector<HTMLElement>("[data-inspector-more]")?.focus();
    return true;
  }
  if (!onButton && !target?.closest?.("[data-inspector-menu]")) {
    return false;
  }
  if (event.key === "Tab") {
    // Put away before focus moves on, so it is never left inside a hidden menu.
    panel.inspectorMenuOpen = false;
    panel.syncInspectorMenu();
    return true;
  }
  const items = panel.inspectorMenuItems();
  const next = rovingIndex(event.key, items.indexOf(target as HTMLElement), items.length);
  if (next === undefined) {
    return false;
  }
  event.preventDefault();
  items[next]?.focus();
  return true;
}

/**
 * While the options editor or the larger text editor is up, Escape closes it and nothing reaches the
 * panel's own Save/Cancel shortcuts behind it. Enter in the options editor's add row adds the option;
 * in the larger text editor it is a new line in source text and nothing in any other text, as it is
 * nothing in an option's boxes: Done is the button's.
 */
function editorDialog(panel: InspectorInternals, event: KeyboardEvent): boolean {
  // Only the dialogs' chunk opens one, so with a dialog up it is in.
  const dialogs = loadedDialogs();
  if ((!panel.optionsEditor && !panel.textEditor) || !dialogs) {
    return false;
  }
  const inAddRow = targetOf(event)?.dataset?.optionsNew !== undefined;
  if (event.key === "Enter" && inAddRow && !panel.optionsDiscard) {
    event.preventDefault();
    dialogs.addOptionRow(panel);
  } else if (event.key === "Enter" && refusesLineBreaks(event.target)) {
    event.preventDefault();
  } else if (event.key === "Escape") {
    // With changes, Escape asks before it discards them; over that question, it keeps editing.
    event.preventDefault();
    dialogs.escapeActiveDialog(panel);
  }
  return true;
}

/**
 * Enter in a box of several lines is a new line, and Escape there is not Discard — the JSON
 * view's editor included, which is no textarea. A growing box says which it is by its mark: source
 * text is such a box, wrapping text is not (its keys are a one-line box's).
 */
function multiLineBox(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  if (isWrappingText(event.target)) {
    return false;
  }
  return event.target instanceof HTMLTextAreaElement || Boolean(targetOf(event)?.closest?.(".json-editor"));
}

/**
 * The Logic tab's formula editor is such a box for Escape too, which closes its suggestions
 * there. (Its Enter is left as it was: a one-line formula's Enter applies.)
 */
function formulaEditorEscape(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  return event.key === "Escape" && Boolean(targetOf(event)?.closest?.(".formula-editor"));
}

/**
 * While a prompt is up, Enter belongs to whichever of its buttons has focus and Escape dismisses
 * it; the claims below would otherwise save or discard behind the prompt's back, leaving it
 * asking about a draft that no longer exists.
 */
function openPrompt(panel: InspectorInternals, event: KeyboardEvent): boolean {
  if (!(panel.ctrl?.unsavedChangesPrompt() || panel.pendingDeleteId || panel.pendingDiscard)) {
    return false;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    panel.dismissPrompt();
  }
  return true;
}

/**
 * On a phone's sheet an Escape the panel leaves alone goes on to close the sheet, which asks about
 * the unapplied change in other words. Where the panel would leave it alone only because nothing
 * there is a request to discard (a section heading, the empty filter box), it asks its own
 * question instead, as in a box: one question for one key, wherever focus is.
 */
function escapeClosesSheetOverDraft(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const subject = panel.subjectId();
  return (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    onPhone(panel) &&
    subject !== undefined &&
    Boolean(panel.ctrl?.hasPendingChanges(subject))
  );
}

/**
 * The filter box finds settings; it neither applies nor discards. Enter there does nothing, and
 * Escape clears the text typed (taking the key only when there was text to clear). Empty, on a
 * phone with a change waiting, its Escape asks as a box's does.
 */
function filterBox(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const box = event.target as Partial<HTMLInputElement> | null;
  if (box?.dataset?.propertyFilter === undefined) {
    return false;
  }
  if (event.key === "Escape" && box.value) {
    event.preventDefault();
    panel.clearFilter();
    return true;
  }
  return !escapeClosesSheetOverDraft(panel, event);
}

/**
 * Enter on a button is that button's press, which the browser makes of the key; applying the
 * draft instead would lose the press.
 */
function enterOnButton(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  return event.key === "Enter" && event.target instanceof HTMLButtonElement;
}

/**
 * Enter on a section heading toggles that section; committing the draft instead would make the
 * panel's own furniture save an edit the author was only navigating past. Its Escape is nothing,
 * except on a phone with a change waiting, where it asks as a box's does.
 */
function sectionHeading(panel: InspectorInternals, event: KeyboardEvent): boolean {
  return (
    event.target instanceof HTMLElement &&
    event.target.closest("summary") !== null &&
    !escapeClosesSheetOverDraft(panel, event)
  );
}

/**
 * The tabs are one Tab stop: Left and Right move between them in the direction they read,
 * wrapping, and Home and End go to the ends. Moving opens nothing: Enter and Space do.
 */
function tabList(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const list = targetOf(event)?.closest?.('[role="tablist"]');
  if (!list || event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  const tabs = [...list.querySelectorAll<HTMLElement>("[data-inspector-tab]")];
  const at = tabs.indexOf(event.target as HTMLElement);
  const rtl = getComputedStyle(panel).direction === "rtl";
  const steps: Partial<Record<string, string>> = {
    ArrowRight: rtl ? "ArrowUp" : "ArrowDown",
    ArrowLeft: rtl ? "ArrowDown" : "ArrowUp",
    Home: "Home",
    End: "End"
  };
  const next = at < 0 ? undefined : rovingIndex(steps[event.key] ?? "", at, tabs.length);
  if (next === undefined) {
    return false;
  }
  event.preventDefault();
  for (const [index, tab] of tabs.entries()) {
    tab.tabIndex = index === next ? 0 : -1;
  }
  tabs[next]!.focus();
  return true;
}

/** Enter and Escape act on this panel's own subject, not on whatever else is drafted. */
function noSubject(panel: InspectorInternals): boolean {
  return panel.subjectId() === undefined;
}

/** Whether the key is Enter in the Label box. */
function enterInLabel(event: KeyboardEvent): boolean {
  return event.key === "Enter" && targetOf(event)?.dataset?.prop === "label";
}

/**
 * Enter with an unapplied change applies it. In the Label box it goes on to the next control, as
 * a form's own Enter would, rather than leaving the author on the box (or its "?").
 */
function enterApplies(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const subject = panel.subjectId();
  if (event.key !== "Enter" || subject === undefined || !panel.ctrl?.hasPendingChanges(subject)) {
    return false;
  }
  const inLabel = enterInLabel(event);
  event.preventDefault();
  panel.saveDraft();
  // Not when the Save was held (a problem it went to, a confirmation it raised).
  if (inLabel && !panel.ctrl.hasPendingChanges(subject)) {
    panel.focusAfterLabel();
  }
  return true;
}

/** Enter in the Label box with nothing to apply still goes on to the next control. */
function enterInLabelMovesOn(panel: InspectorInternals, event: KeyboardEvent): boolean {
  if (!enterInLabel(event)) {
    return false;
  }
  event.preventDefault();
  panel.focusAfterLabel();
  return true;
}

/**
 * Enter in wrapping text with nothing to apply: no line break typed, as a one-line box types none.
 * (A line break already stored stays; one asked for without a keydown is `bindLineBreaks`'s.)
 */
function enterInWrappingText(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || !isWrappingText(event.target)) {
    return false;
  }
  event.preventDefault();
  return true;
}

/**
 * A select's open list takes the Escape, which closes it: no question about the draft. Not
 * prevented either, which would keep the list open.
 */
function escapeOnOpenList(_panel: InspectorInternals, event: KeyboardEvent): boolean {
  return event.key === "Escape" && selectListOpen(event.target);
}

/**
 * Escape never throws changes away by itself: it asks. An Escape something in the panel already
 * used is left alone (see `escapeMayAsk`). Taken, always: the browser would otherwise cancel the
 * modal question in the same key press, and a phone's sheet would close under it.
 */
function escapeAsks(panel: InspectorInternals, event: KeyboardEvent): boolean {
  const subject = panel.subjectId();
  if (!escapeMayAsk(event) || subject === undefined || !panel.ctrl?.hasPendingChanges(subject)) {
    return false;
  }
  event.preventDefault();
  panel.askDiscard(subject);
  return true;
}

/** The claims on a key, in the order they are asked. */
const KEY_CLAIMS: readonly KeyClaim[] = [
  // A key an input method is composing with: first, as no other claim may read it as Enter or Escape.
  composition,
  // The ⋯ menu's keys: before the boxes and prompts, as the open menu is over them and its Escape only closes it.
  moreMenu,
  // The options dialog and the larger text editor are modal: before the boxes of several lines, as the larger editor's
  // box is one and its Escape is the dialog's, and before the prompts and the panel's own keys, which are behind it.
  editorDialog,
  // A textarea or the JSON editor keeps Enter and Escape: before the prompts, wherever it sits.
  multiLineBox,
  // The formula editor's Escape closes its suggestions: right after the boxes it counts among, Escape only.
  formulaEditorEscape,
  // A prompt or a pending delete is up: before every claim that could apply or discard behind it.
  openPrompt,
  // The filter box neither applies nor discards: after the dialogs and prompts, which still take their Escape.
  // Empty, on a phone over a waiting change, its Escape goes on to Escape asks.
  filterBox,
  // The tabs' arrows: after the prompts, whose dialogs are over them; no other claim reads an arrow there.
  tabList,
  // Enter on a button presses it: before Enter applies, which would lose the press; Escape goes on.
  enterOnButton,
  // A section heading keeps Enter and Escape: before the subject's keys, as it is the panel's furniture.
  // On a phone over a waiting change its Escape goes on to Escape asks.
  sectionHeading,
  // Nothing to apply or discard without a subject: before the claims that act on it.
  noSubject,
  // Enter applies an unapplied change: before the Label box's own Enter, which follows an Apply.
  enterApplies,
  // Enter in the Label box moves on when there is nothing to apply: after Enter applies.
  enterInLabelMovesOn,
  // Enter in wrapping text types no line break when there is nothing to apply: after Enter applies, which takes it first.
  enterInWrappingText,
  // A select's open list closes on Escape: before Escape asks, so closing a list raises no question.
  escapeOnOpenList,
  // Escape with an unapplied change asks: last, as every claim above may take Escape first.
  escapeAsks
];

/** Binds the panel's keys on its shadow root: each key goes to the first claim that takes it. */
export function bindKeys(panel: InspectorInternals): void {
  panel.root.addEventListener("keydown", (event) => {
    const keyEvent = event as KeyboardEvent;
    KEY_CLAIMS.some((claim) => claim(panel, keyEvent));
  });
  bindLineBreaks(panel);
}

/**
 * The line breaks a box refuses, however they come. A phone's keyboard often sends its
 * return with no keydown to read (or one an input method keeps), only the line break it asks the
 * box for: that is Enter, so it applies the draft as Enter does, unless a dialog or a prompt is
 * up. (A pasted one becomes a space: see `bindEdits`.)
 */
function bindLineBreaks(panel: InspectorInternals): void {
  panel.root.addEventListener("beforeinput", (event) => {
    if (!refusesLineBreaks(event.target) || !asksForLineBreak(event)) {
      return;
    }
    event.preventDefault();
    const subject = panel.subjectId();
    // What the dialogs' and the prompts' claims hold Enter back for.
    const held = Boolean(
      panel.optionsEditor ||
      panel.textEditor ||
      panel.ctrl?.unsavedChangesPrompt() ||
      panel.pendingDeleteId ||
      panel.pendingDiscard
    );
    if ((event as InputEvent).isComposing || held || subject === undefined || !panel.ctrl?.hasPendingChanges(subject)) {
      return;
    }
    panel.saveDraft();
  });
}
