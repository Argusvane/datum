/**
 * The inspector's clicks: every button the panel draws (the head, the filter's line, the rows,
 * the prompts, the tabs, the footer, a mode's parts, the Logic tab's rules), a press on the options
 * editor's title bar, and a section opened or folded. The inspector calls `bindClicks` where it
 * binds its other listeners, handing itself over as an {@link InspectorInternals}.
 */
import type { InspectorTab } from "../builder-shared.js";
import { unsavedAnswerOf } from "../builder-shared.js";
import type { BuilderOpenModeDetail } from "../shell/builder-modes.js";
import { removesReferences, type BuilderOpenPanelDetail } from "./panel-shared.js";
import {
  beginOptionsDrag,
  handleOptionsClick,
  startMessagesEditor,
  startOptionsEditor
} from "./inspector-options-dialog.js";
import { handleFormulaFeedbackClick, handleRulesClick, syncRulesToPainted, waysOf } from "./inspector-rules.js";
import { startTextEditor } from "./inspector-text-dialog.js";
import { emptyExpressionState, emptyRulesState, type InspectorInternals } from "./inspector-shared.js";
import { syncBoxesToPainted } from "./inspector-focus.js";
import { placeFindingFocus, FINDING_FOCUS_LIFE_MS } from "./inspector-mode-parts.js";
import { applyPatternPreset, applyValueMapOrder, applyValueMapStale, fileErrors } from "./inspector-field-edits.js";
import { panelProblems } from "./inspector-problems.js";
import { formLoad, hold } from "../../held.js";

function onClick(panel: InspectorInternals, event: Event): void {
  // A click a script dispatches on the shadow root itself has no element to act on.
  if (!(event.target instanceof Element)) {
    return;
  }
  const target = event.target;
  if (target.closest("[data-panel-toggle]")) {
    panel.toggleCollapsed();
    return;
  }

  // The options editor and the larger text editor are modal while one is up, so its controls are
  // the only clicks that can arrive; the row that opens it is the one click that can arrive before.
  if (handleOptionsClick(panel, target)) {
    return;
  }
  // The pointer line under a component's texts: the shell opens the
  // Languages workspace on this component, through the leave guard. The event is the one the
  // workspace raises for the other way round; the shell tells them apart by where it came from.
  if (target.closest("[data-open-in-languages]")) {
    const componentId = panel.subjectId();
    if (componentId !== undefined) {
      panel.dispatchEvent(
        new CustomEvent<{ componentId: string }>("builder-languages-goto", {
          detail: { componentId },
          bubbles: true,
          composed: true
        })
      );
    }
    return;
  }
  // The header and footer are edited in the Header & footer panel; the row's
  // button asks the shell — or whatever hosts this panel on its own — to open it there.
  const openChrome = target.closest<HTMLElement>("[data-chrome-open]")?.dataset.chromeOpen;
  if (openChrome) {
    panel.dispatchEvent(
      new CustomEvent<BuilderOpenPanelDetail>("builder-open-panel", {
        detail: { panel: "chrome", region: openChrome === "footer" ? "footer" : "header" },
        bubbles: true,
        composed: true
      })
    );
    return;
  }
  // A mode's row on the form's settings opens the mode that owns it.
  const openMode = target.closest<HTMLElement>("[data-root-setting-open]");
  if (openMode) {
    const documentId = openMode.dataset.rootSettingDocument;
    panel.dispatchEvent(
      new CustomEvent<BuilderOpenModeDetail>("builder-open-mode", {
        detail: {
          mode: openMode.dataset.rootSettingOpen ?? "",
          ...(documentId !== undefined ? { document: documentId } : {})
        },
        bubbles: true,
        composed: true
      })
    );
    return;
  }
  const matchByOrder = target.closest<HTMLElement>("[data-value-map-order]")?.dataset.valueMapOrder;
  const orderNode = panel.subjectId();
  if (matchByOrder !== undefined && orderNode) {
    applyValueMapOrder(panel, orderNode, matchByOrder);
    return;
  }
  // "Suggest: validate as email": the preset goes into the draft, as the Format box would.
  const presetApply = target.closest<HTMLElement>("[data-preset-apply]")?.dataset.presetApply;
  if (presetApply !== undefined && orderNode) {
    applyPatternPreset(panel, orderNode, presetApply);
    return;
  }
  const removeStale = target.closest<HTMLElement>("[data-value-map-stale]")?.dataset.valueMapStale;
  if (removeStale !== undefined && orderNode) {
    applyValueMapStale(panel, orderNode, removeStale);
    return;
  }
  // "Show all 12" under a long value map: its other rows, in place. The button goes with the paint,
  // so focus goes to the first row it showed.
  const showAll = target.closest<HTMLElement>("[data-value-map-all]")?.dataset.valueMapAll;
  if (showAll !== undefined) {
    const rows = (): HTMLElement[] =>
      [...panel.root.querySelectorAll<HTMLElement>("[data-value-map-row]")].filter(
        (row) => row.dataset.valueMapProp === showAll
      );
    const shown = rows().length;
    panel.openValueMaps.add(showAll);
    panel.paint();
    rows()[shown]?.focus();
    return;
  }
  const editOptions = target.closest<HTMLElement>("[data-options-edit]")?.dataset.optionsEdit;
  if (editOptions) {
    startOptionsEditor(panel, editOptions);
    return;
  }
  const editMessages = target.closest<HTMLElement>("[data-messages-edit]")?.dataset.messagesEdit;
  if (editMessages) {
    startMessagesEditor(panel, editMessages);
    return;
  }
  // "Open larger" under a long text: the same text in a dialog's one large box.
  const openLarger = target.closest<HTMLElement>("[data-open-larger]")?.dataset.openLarger;
  if (openLarger) {
    startTextEditor(panel, openLarger);
    return;
  }
  // A `file` control: Choose… opens the row's hidden picker; Remove clears the property.
  const pickFile = target.closest<HTMLElement>("[data-file-pick]");
  if (pickFile) {
    pickFile.closest("[data-file-row]")?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
    return;
  }
  const clearFile = target.closest<HTMLElement>("[data-file-clear]")?.dataset.fileClear;
  const clearNode = panel.subjectId();
  if (clearFile !== undefined && clearNode) {
    fileErrors(panel, clearNode).delete(clearFile);
    panel.ctrl?.setDraftProperty(clearNode, clearFile, undefined);
    return;
  }
  // "Show set only": the body lists what is set, or the open tab again; focus stays on the button.
  if (target.closest("[data-inspector-set-only]")) {
    panel.toggleSetOnly();
    return;
  }
  // The filter's Clear: the text goes, the open tab is back, and focus stays in the box.
  if (target.closest("[data-inspector-find-clear]")) {
    panel.clearFilter();
    panel.root.querySelector<HTMLInputElement>("[data-property-filter]")?.focus();
    return;
  }
  // The line over what a search found only by choices or help opens and closes it in place.
  const more = target.closest<HTMLButtonElement>("[data-inspector-found-more]");
  if (more) {
    const open = more.getAttribute("aria-expanded") !== "true";
    more.setAttribute("aria-expanded", String(open));
    panel.root.querySelector<HTMLElement>("#inspector-found-more")?.toggleAttribute("hidden", !open);
    panel.findMoreOpen = { words: panel.findWords(), open };
    return;
  }
  // A property's "?" shows or hides its description in place — no repaint for a click
  // that changes no state of the form; the set keeps it open across the next one.
  const helpToggle = target.closest<HTMLButtonElement>("[data-help-toggle]");
  if (helpToggle) {
    const path = helpToggle.dataset.helpToggle ?? "";
    const controls = helpToggle.getAttribute("aria-controls");
    // The id is propertyDomId's own output, letters, digits, - and _ only, so an attribute
    // selector needs no escaping (and CSS.escape is not in every DOM, jsdom included).
    const help = controls ? panel.root.querySelector<HTMLElement>(`[id="${controls}"]`) : null;
    const open = helpToggle.getAttribute("aria-expanded") !== "true";
    helpToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (help) {
      help.hidden = !open;
    }
    panel.noteHelp(path, open);
    return;
  }

  // A prompt is modal (see openPrompt), so while one is up its buttons are the only
  // clicks that can arrive. The unsaved-changes prompt first.
  const answer = unsavedAnswerOf(target);
  if (answer) {
    if (answer === "discard") {
      // Working rule state is derived from the draft, so it goes with it (as on Cancel), and
      // so does the text typed in an expression box.
      panel.rulesState = emptyRulesState("");
      panel.expressionState = emptyExpressionState("");
    }
    panel.ctrl?.answerUnsavedChangesPrompt(answer);
    if (answer === "stay") {
      // Keeping on editing a draft Save could not take goes to what held it back; any other
      // goes back to the box the author left.
      panel.keepEditing();
    }
    return;
  }

  // Then the delete confirmation.
  const confirmId = target.closest<HTMLElement>("[data-confirm-delete]")?.dataset.confirmDelete;
  if (confirmId) {
    panel.pendingDeleteId = undefined;
    // With "Also remove references" ticked, what names it goes in the same undo step.
    if (removesReferences(target.closest("dialog"))) {
      panel.ctrl?.remove(confirmId, { removeReferences: true });
    } else {
      panel.ctrl?.remove(confirmId);
    }
    return;
  }
  if (target.closest("[data-confirm-cancel]")) {
    panel.pendingDeleteId = undefined;
    panel.paint();
    return;
  }
  // Then Escape's question about the draft.
  if (target.closest("[data-discard-keep]")) {
    panel.answerDiscard(false);
    return;
  }
  if (target.closest("[data-discard-confirm]")) {
    panel.answerDiscard(true);
    return;
  }

  // The head's ⋯ opens its menu; a click anywhere else in the panel closes it.
  if (target.closest("[data-inspector-more]")) {
    panel.toggleInspectorMenu();
    return;
  }
  if (panel.inspectorMenuOpen) {
    // Closed in place, before anything below paints: a click on the tab already open paints the
    // markup the panel last wrote, which writes nothing, and would leave the menu on the page.
    panel.inspectorMenuOpen = false;
    panel.syncInspectorMenu();
  }
  // "Show all help": its item in the menu ticks and unticks it, and Hide on its line unticks it.
  if (target.closest("[data-inspector-all-help]")) {
    panel.setAllHelp(!panel.allHelp);
    return;
  }
  if (target.closest("[data-inspector-all-help-hide]")) {
    panel.setAllHelp(false);
    return;
  }
  const tab = target.closest<HTMLElement>("[data-inspector-tab]")?.dataset.inspectorTab as InspectorTab | undefined;
  if (tab && panel.tabShown(tab)) {
    panel.tab = tab;
    panel.noteTabSubject();
    panel.paint();
    return;
  }

  // The footer's count: straight to a lone problem, or the list of several.
  if (target.closest("[data-inspector-problems]")) {
    const controller = panel.ctrl;
    const nodeId = panel.subjectId();
    const problems =
      controller && nodeId !== undefined
        ? panelProblems(panel, controller, nodeId, controller.inspectorModel(nodeId))
        : [];
    if (problems.length === 1) {
      panel.showProblem(problems[0]!.target);
    } else if (problems.length > 1) {
      panel.problemListOpen = !panel.problemListOpen;
      panel.paint();
      panel.root
        .querySelector<HTMLElement>(panel.problemListOpen ? "[data-problem-go]" : "[data-inspector-problems]")
        ?.focus();
    }
    return;
  }
  // Edit beside the line under Required: to the "Required when" rule.
  if (target.closest("[data-required-rule-edit]")) {
    panel.goToRule("requiredWhen");
    return;
  }
  const problemTarget = target.closest<HTMLElement>("[data-problem-go]")?.dataset.problemGo;
  if (problemTarget !== undefined) {
    panel.showProblem(problemTarget);
    return;
  }

  if (target.closest("[data-inspector-save]")) {
    panel.saveDraft();
    return;
  }
  if (target.closest("[data-inspector-cancel]")) {
    // Working rule state is derived from the draft, so it goes with it — and the JSON
    // view's text and the expression boxes' text, which may hold what never reached the draft.
    panel.rulesState = emptyRulesState("");
    panel.jsonState = undefined;
    panel.expressionState = emptyExpressionState("");
    panel.ctrl?.discardDraft(panel.subjectId());
    panel.paint();
    syncBoxesToPainted(panel.root);
    syncRulesToPainted(panel);
    return;
  }
  if (target.closest("[data-inspector-delete]")) {
    panel.pendingDeleteId = panel.subjectId();
    panel.deleteHeld = hold(
      formLoad(() => panel.ctrl),
      () => panel.subjectId()
    );
    panel.paint();
    return;
  }
  // A mode's button in the about card ("Take it off this step"): the shell's run,
  // which goes through the unsaved-edits guard of what this panel edits.
  const modeAction = target.closest<HTMLElement>("[data-inspector-mode-action]")?.dataset.inspectorModeAction;
  if (modeAction !== undefined) {
    panel.modeActionsValue.find((action) => action.id === modeAction)?.run();
    return;
  }
  // The mode's findings card: a fix runs, a finding selects what it is about on the mode's canvas.
  const fixButton = target.closest<HTMLElement>("[data-finding-fix]");
  if (fixButton) {
    const index = panel.modeFindingsValue.findIndex((found) => found.id === fixButton.dataset.findingFix);
    const fix = panel.modeFindingsValue[index]?.fixes.find((entry) => entry.id === fixButton.dataset.fixId);
    if (fix) {
      panel.findingFixFocus = {
        id: fixButton.dataset.findingFix ?? "",
        fixId: fixButton.dataset.fixId ?? "",
        index,
        until: Date.now() + FINDING_FOCUS_LIFE_MS
      };
      fix.run();
      // A fix that repainted the card as it ran: focus has fallen already.
      placeFindingFocus(panel);
    }
    return;
  }
  const selectButton = target.closest<HTMLElement>("[data-finding-select]");
  if (selectButton) {
    panel.modeFindingsValue.find((found) => found.id === selectButton.dataset.findingSelect)?.select?.();
    return;
  }

  const nodeId = panel.subjectId();

  // A step's Go to rule opens in the Logic editor; New rule makes one there.
  // The rules and ways are drawn on the Logic tab, and among what a search finds on any tab.
  const rulesDrawn = panel.tab === "rules" || panel.findShownValue;
  const way = target.closest<HTMLElement>("[data-rule-way]")?.dataset.ruleWay;
  if (rulesDrawn && way !== undefined) {
    const ways = waysOf(panel, nodeId);
    if (way === "new") {
      ways?.newRule?.run();
    } else {
      ways?.rows[Number(way)]?.open?.();
    }
    return;
  }

  if (
    nodeId &&
    (rulesDrawn ? handleRulesClick(panel, target, nodeId) : handleFormulaFeedbackClick(panel, target, nodeId))
  ) {
    return;
  }
}

/**
 * `<details>` toggles itself; the panel only has to remember which ones are open so the next
 * repaint does not snap them shut.
 */
function onToggle(panel: InspectorInternals, event: Event): void {
  const target = event.target as HTMLDetailsElement;
  // Property sections remember the collapsed ones, so a new section defaults open, and
  // the opened ones of those that start folded, so they stay open.
  const inspectorSection = target.dataset.inspectorSection;
  if (inspectorSection !== undefined) {
    if (target.open) {
      panel.collapsedSections.delete(inspectorSection);
      panel.openedSections.add(inspectorSection);
    } else {
      panel.collapsedSections.add(inspectorSection);
      panel.openedSections.delete(inspectorSection);
    }
    panel.refreshSectionSummary(target);
    if (!target.open) {
      panel.revealFoldedSection(target);
    }
    return;
  }
  const ruleSection = target.dataset.ruleSection;
  const nodeId = panel.subjectId();
  if (ruleSection !== undefined && nodeId) {
    const working = panel.rules(nodeId);
    if (target.open) {
      working.open.add(ruleSection);
    } else {
      working.open.delete(ruleSection);
    }
  }
}

/** Binds the panel's clicks, its options editor's drag and its sections' toggles on its shadow root. */
export function bindClicks(panel: InspectorInternals): void {
  // Dragging the options editor's title bar moves it.
  panel.root.addEventListener("pointerdown", (event) => {
    const handle = (event.target as Partial<Element> | null)?.closest?.<HTMLElement>("[data-options-drag]");
    if (handle) {
      beginOptionsDrag(panel, event as PointerEvent, handle);
    }
  });

  panel.root.addEventListener("click", (event) => onClick(panel, event));

  // `toggle` does not bubble, so this listens on the capture phase — non-bubbling events still
  // travel down to their target.
  panel.root.addEventListener("toggle", (event) => onToggle(panel, event), true);
}
