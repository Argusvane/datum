/**
 * The shell's own input: the clicks and changes on its markup and its keyboard shortcuts, each
 * matched along the event's path and handed to what it names. Functions over the builder
 * element, which listens and calls them.
 */
import type { BuilderController } from "../../controller/builder-controller.js";
import { composingKey } from "../builder-shared.js";
import type { BuilderMode } from "../builder-modes.js";
import type { DatumBuilderPanel } from "./element-types.js";
import { type BuilderWorkspace, isWorkspace } from "./workspace-ids.js";
import { STRIP_PANEL_IDS } from "./strip-panels.js";
import type { PhoneSheet } from "./phone-tier.js";

/** What the shell's clicks, changes and keys read and drive on the builder element. */
export interface ShellEventsHost {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  activeMode: BuilderMode;
  activePanel: DatumBuilderPanel | undefined;
  renaming: { mode: BuilderMode; id: string } | undefined;
  phone: boolean;
  sheetKind: PhoneSheet | undefined;
  setWorkspace(id: BuilderWorkspace): boolean;
  historyStep(direction: "undo" | "redo", controller?: BuilderController, options?: { own?: boolean }): void;
  hostPanels(): HTMLElement[];
  hostStripItems(): HTMLElement[];
  readPreviewChrome(): void;
  readTrySubmission(target: HTMLElement): void;
  readHostValues(box: HTMLTextAreaElement): void;
  runSourceAction(button: HTMLElement): void;
  pickBinding(controller: BuilderController, id: string | undefined): void;
  switchPanel(panel: DatumBuilderPanel | undefined): void;
  closeSheet(): void;
  onPhoneClick(has: (key: string) => HTMLElement | undefined): boolean;
  renderDocuments(): void;
  documentMenuEl(): HTMLElement;
  toggleDocumentMenu(): void;
  closeDocumentMenu(): void;
  runDocumentAction(button: HTMLElement): void;
  focusDocumentLabel(): void;
  commitRename(value: string): void;
}

export function onChange(shell: ShellEventsHost, event: Event): void {
  const target = event.target as HTMLSelectElement;
  const controller = shell.activeMode.controller;
  if (target?.closest?.("[data-preview-chrome]")) {
    shell.readPreviewChrome();
    return;
  }
  if (target?.dataset?.showHidden !== undefined) {
    controller.setShowHiddenComponents((target as unknown as HTMLInputElement).checked);
    return;
  }
  if (target?.closest?.("[data-settings-submit]")) {
    shell.readTrySubmission(target);
    return;
  }
  if (target?.dataset?.hostValues !== undefined) {
    shell.readHostValues(target as unknown as HTMLTextAreaElement);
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
    shell.pickBinding(shell.ctrl, target.value);
  }
}

export function onClick(shell: ShellEventsHost, event: Event): void {
  const path = event.composedPath() as HTMLElement[];
  const has = (key: string): HTMLElement | undefined => path.find((el) => el?.dataset?.[key] !== undefined);
  // A phone's own controls: the Menu button, the drawer, the sheets, the bottom bar's extras.
  if (shell.onPhoneClick(has)) {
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
    shell.runSourceAction(source);
    return;
  }
  /*
   * A strip item, not merely something carrying `data-panel`: a host's panel names itself
   * the same way, and without this a click anywhere inside that panel read as a click on
   * the item that opens it — and closed it. The shell's own items sit under `[data-strip]`;
   * a host's are slotted into it, so they answer for their slot instead.
   */
  const strip = path.find(
    (el) =>
      el?.dataset?.panel !== undefined &&
      (el.closest?.("[data-strip]") !== null || el.assignedSlot?.name === "strip")
  );
  if (strip) {
    const panel = strip.dataset.panel;
    if (panel !== undefined && (STRIP_PANEL_IDS.has(panel) || shell.hostPanels().some((hosted) => hosted.dataset.panel === panel))) {
      shell.switchPanel(shell.activePanel === panel ? undefined : panel);
    }
    return;
  }
  if (has("documentMenu")) {
    shell.toggleDocumentMenu();
    return;
  }
  const action = has("documentAction");
  if (action) {
    shell.runDocumentAction(action);
    return;
  }
  if (has("documentRemoveKeep")) {
    shell.closeDocumentMenu();
    shell.focusDocumentLabel();
    return;
  }
  if (has("documentRename")) {
    // Typing in the rename box is not a click on the dropdown.
    return;
  }
  if (!has("documentMenuPopover")) {
    shell.closeDocumentMenu();
  }
}

export function onKeyDown(shell: ShellEventsHost, event: KeyboardEvent): void {
  // An input method's own Enter and Escape: the rename box keeps the half-typed name, and a
  // phone's sheet stays up over the box being typed in.
  if (composingKey(event)) {
    return;
  }
  const target = event.target as HTMLElement;
  if (target?.dataset?.documentRename !== undefined) {
    if (event.key === "Enter") {
      event.preventDefault();
      shell.commitRename((target as HTMLInputElement).value);
      shell.focusDocumentLabel();
    } else if (event.key === "Escape") {
      event.preventDefault();
      shell.renaming = undefined;
      shell.renderDocuments();
      shell.focusDocumentLabel();
    }
    return;
  }
  // A phone's sheet or drawer goes on Escape; a surface's own editor answers for itself.
  if (event.key === "Escape" && shell.phone && shell.sheetKind !== undefined && shell.sheetKind !== "surface") {
    event.preventDefault();
    shell.closeSheet();
    return;
  }
  if (event.key === "Escape" && !shell.documentMenuEl().hidden) {
    event.preventDefault();
    // Focus goes back to the label that opened it.
    shell.closeDocumentMenu();
    shell.rootNode.querySelector<HTMLElement>("[data-document-menu]")?.focus();
    return;
  }
  // The document's menu: the arrows walk its items,
  // wrapping, and Home and End jump to the ends, as a menu's do.
  if (
    !shell.documentMenuEl().hidden &&
    target?.getAttribute?.("role") === "menuitem" &&
    (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End")
  ) {
    const items = [...shell.documentMenuEl().querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])")];
    const index = items.indexOf(target);
    if (index >= 0) {
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      items[next]?.focus();
    }
    return;
  }
  // Arrow keys walk the strip and the tab strip; Enter/Space activate through the button.
  if (target?.dataset?.panel !== undefined && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    // A host's items too, slotted after the shell's: the keydown reaches here through their slot.
    const buttons = [
      // Not an item another workspace owns: it is not drawn, so the keys pass it by.
      ...shell.rootNode.querySelectorAll<HTMLElement>("[data-strip] [data-panel]:not([hidden]):not([data-out-of-workspace])"),
      ...shell.hostStripItems().filter((item) => !item.hasAttribute("hidden") && !item.hasAttribute("data-out-of-workspace") && !item.matches(":disabled"))
    ];
    const index = buttons.indexOf(target);
    if (index >= 0) {
      event.preventDefault();
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    }
    return;
  }
}

export function onFocusOut(shell: ShellEventsHost, event: FocusEvent): void {
  const target = event.target as HTMLElement;
  if (target?.dataset?.documentRename !== undefined && shell.renaming) {
    // Leaving the box commits what was typed, like a spreadsheet cell.
    shell.commitRename((target as HTMLInputElement).value);
  }
}
