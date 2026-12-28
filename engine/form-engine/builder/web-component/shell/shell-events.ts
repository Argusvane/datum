/**
 * The shell's own input: the clicks and changes on its markup and its keyboard shortcuts, each
 * matched along the event's path and handed to what it names. Functions over the builder
 * element, which listens and calls them.
 */
import { composingKey } from "../../composing-key.js";
import { isWorkspace } from "./workspace-ids.js";
import { STRIP_PANEL_IDS } from "./strip-panels.js";
import type { ShellInternals } from "./shell-internals.js";
import { readPreviewChrome, readTrySubmission } from "./try-it-wiring.js";
import { readHostValues, pickBinding, runSourceAction } from "./bar-controls.js";
import { onPhoneClick, closeSheet } from "./phone-tier.js";
import { hostPanels, hostStripItems } from "./shell-dom.js";
import { switchPanel } from "./strip-panel-state.js";
import {
  toggleDocumentMenu,
  runDocumentAction,
  closeDocumentMenu,
  focusDocumentLabel,
  commitRename,
  renderDocuments,
  documentMenuEl
} from "./modes-and-documents.js";
import { menuItemsOf, rovingIndex } from "../shared/menu-keys.js";

export function onChange(shell: ShellInternals, event: Event): void {
  // A change dispatched on the shadow root itself has no element for a target.
  const target = event.target as Partial<HTMLSelectElement> | null;
  const controller = shell.activeMode.controller;
  if (target?.closest?.("[data-preview-chrome]")) {
    readPreviewChrome(shell);
    return;
  }
  if (target?.dataset?.showHidden !== undefined) {
    controller.setShowHiddenComponents((target as unknown as HTMLInputElement).checked);
    return;
  }
  if (target?.closest?.("[data-settings-submit]")) {
    readTrySubmission(shell, target as HTMLElement);
    return;
  }
  if (target?.dataset?.hostValues !== undefined) {
    readHostValues(shell, target as unknown as HTMLTextAreaElement);
    return;
  }
  if (target?.dataset?.previewWidth !== undefined) {
    // "custom" is a display state, not a choice — it is selected programmatically when the
    // width matches no device, and choosing it by hand would mean nothing. Nor is there a
    // choice to make while the tree fixes the width (the picker is hidden then).
    if (target.value === "custom" || controller.sheetWidth() !== undefined) {
      return;
    }
    controller.setPreviewWidth(target.value === "" ? undefined : Number(target.value));
    return;
  }
  if (target?.dataset?.binding !== undefined) {
    pickBinding(shell, shell.ctrl, target.value);
  }
}

export function onClick(shell: ShellInternals, event: Event): void {
  const path = event.composedPath() as HTMLElement[];
  // The path ends at the shadow root, the document and the window, which have no dataset.
  const marks = (el: HTMLElement): DOMStringMap | undefined => (el as Partial<HTMLElement>).dataset;
  const has = (key: string): HTMLElement | undefined => path.find((el) => marks(el)?.[key] !== undefined);
  // A phone's own controls: the Menu button, the drawer, the sheets, the bottom bar's extras.
  if (onPhoneClick(shell, has)) {
    return;
  }
  // The bar's icon buttons. Matched along the path, not on the target: the click usually
  // lands on the icon's own SVG.
  if (has("undo")) {
    shell.historyStep("undo");
    return;
  }
  if (has("redo")) {
    shell.historyStep("redo");
    return;
  }
  const workspaceTab = has("workspaceTab");
  if (workspaceTab) {
    const id = workspaceTab.dataset.workspaceTab;
    if (isWorkspace(id)) {
      shell.setWorkspace(id);
    }
    return;
  }
  const source = has("sourceEdit") ?? has("sourceApply") ?? has("sourceCancel") ?? has("sourceClear");
  if (source) {
    runSourceAction(shell, source);
    return;
  }
  /*
   * A strip item, not merely something carrying `data-panel`: a host's panel names itself
   * the same way, and without this a click anywhere inside that panel read as a click on
   * the item that opens it — and closed it. The shell's own items sit under `[data-strip]`;
   * a host's are slotted into it, so they answer for their slot instead.
   */
  const strip = path.find(
    (el) => marks(el)?.panel !== undefined && (el.closest("[data-strip]") !== null || el.assignedSlot?.name === "strip")
  );
  if (strip) {
    const panel = strip.dataset.panel;
    if (
      panel !== undefined &&
      (STRIP_PANEL_IDS.has(panel) || hostPanels(shell).some((hosted) => hosted.dataset.panel === panel))
    ) {
      switchPanel(shell, shell.activePanel === panel ? undefined : panel);
    }
    return;
  }
  if (has("documentMenu")) {
    toggleDocumentMenu(shell);
    return;
  }
  const action = has("documentAction");
  if (action) {
    runDocumentAction(shell, action);
    return;
  }
  if (has("documentRemoveKeep")) {
    closeDocumentMenu(shell);
    focusDocumentLabel(shell);
    return;
  }
  if (has("documentRename")) {
    // Typing in the rename box is not a click on the dropdown.
    return;
  }
  if (!has("documentMenuPopover")) {
    closeDocumentMenu(shell);
  }
}

export function onKeyDown(shell: ShellInternals, event: KeyboardEvent): void {
  // An input method's own Enter and Escape: the rename box keeps the half-typed name, and a
  // phone's sheet stays up over the box being typed in.
  if (composingKey(event)) {
    return;
  }
  // A key dispatched on the shadow root itself has no element for a target.
  const target = event.target as Partial<HTMLElement> | null;
  if (target?.dataset?.documentRename !== undefined) {
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename(shell, (target as HTMLInputElement).value);
      focusDocumentLabel(shell);
    } else if (event.key === "Escape") {
      event.preventDefault();
      shell.renaming = undefined;
      renderDocuments(shell);
      focusDocumentLabel(shell);
    }
    return;
  }
  // A phone's sheet or drawer goes on Escape; a surface's own editor answers for itself, and so
  // does a panel in the sheet that already used the key (a discarded draft, a closed menu).
  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    shell.phone &&
    shell.sheetKind !== undefined &&
    shell.sheetKind !== "surface"
  ) {
    event.preventDefault();
    closeSheet(shell);
    return;
  }
  if (event.key === "Escape" && !documentMenuEl(shell).hidden) {
    event.preventDefault();
    // Focus goes back to the label that opened it.
    closeDocumentMenu(shell);
    shell.rootNode.querySelector<HTMLElement>("[data-document-menu]")?.focus();
    return;
  }
  // The document's label: Down and Up open its menu at the first or the last item.
  if (
    target?.dataset?.documentMenu !== undefined &&
    documentMenuEl(shell).hidden &&
    (event.key === "ArrowDown" || event.key === "ArrowUp")
  ) {
    event.preventDefault();
    toggleDocumentMenu(shell, event.key === "ArrowDown" ? "first" : "last");
    return;
  }
  // Tab puts the menu away and moves on from the label, as focus would else be left in a menu
  // that is gone. The question asked before a delete has no menu role: Tab walks its buttons.
  if (
    event.key === "Tab" &&
    !documentMenuEl(shell).hidden &&
    documentMenuEl(shell).getAttribute("role") === "menu" &&
    (target?.dataset?.documentMenu !== undefined || target?.getAttribute?.("role") === "menuitem")
  ) {
    closeDocumentMenu(shell);
    shell.rootNode.querySelector<HTMLElement>("[data-document-menu]")?.focus();
    return;
  }
  // The document's menu: the arrows walk its items,
  // wrapping, and Home and End jump to the ends, as a menu's do.
  if (
    !documentMenuEl(shell).hidden &&
    target?.getAttribute?.("role") === "menuitem" &&
    (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End")
  ) {
    const items = menuItemsOf(documentMenuEl(shell));
    const index = items.indexOf(target as HTMLElement);
    const next = index >= 0 ? rovingIndex(event.key, index, items.length) : undefined;
    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    }
    return;
  }
  // Arrow keys walk the strip and the tab strip; Enter/Space activate through the button.
  if (target?.dataset?.panel !== undefined && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    // A host's items too, slotted after the shell's: the keydown reaches here through their slot.
    const buttons = [
      // Not an item another workspace owns: it is not drawn, so the keys pass it by.
      ...shell.rootNode.querySelectorAll<HTMLElement>(
        "[data-strip] [data-panel]:not([hidden]):not([data-out-of-workspace])"
      ),
      ...hostStripItems(shell).filter(
        (item) =>
          !item.hasAttribute("hidden") && !item.hasAttribute("data-out-of-workspace") && !item.matches(":disabled")
      )
    ];
    const index = buttons.indexOf(target as HTMLElement);
    if (index >= 0) {
      event.preventDefault();
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    }
    return;
  }
}

export function onFocusOut(shell: ShellInternals, event: FocusEvent): void {
  // A focusout dispatched on the shadow root itself has no element for a target.
  const target = event.target as Partial<HTMLElement> | null;
  if (target?.dataset?.documentRename !== undefined && shell.renaming) {
    // Leaving the box commits what was typed, like a spreadsheet cell.
    commitRename(shell, (target as HTMLInputElement).value);
  }
}
