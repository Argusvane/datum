/**
 * The builder's modes and their documents: registering and removing a mode, putting a mode or
 * one of its documents on the page (and giving way when another switch supersedes it), a
 * document added from the bar or an overview, the bar's document label and menu, and the
 * actions a phone's menu runs on a document. Functions over the builder element; the element
 * keeps the state and the token every switch is checked against.
 */
import type { BuilderWords, BuilderTextCatalog } from "../../logic/builder-texts.js";
import type { FormulaFunctionsSource, DatumBuilderCanvasElement, DatumBuilderFormPanelElement, FormPanelModeSettings } from "../builder-panels.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { setRootStyles } from "../../../render/web-component/root-styles.js";
import {
  PRIMARY_BUILDER_MODE,
  type BuilderDocument,
  type BuilderDocumentChangeDetail,
  type BuilderMode,
  type BuilderModeChangeDetail,
  type BuilderModeContext,
  type CanvasSurfaceOptions,
  type BuilderModeErrorDetail
} from "../builder-modes.js";
import { addressOf, resolveText } from "../../../core/localization/translations.js";
import type { DatumBuilderOverviewElement } from "../../overview/overview-surface.js";
import { type BuilderWorkspace, isDesignerWorkspace, workspaceForMode } from "./workspace-ids.js";
import { documentNoun, documentKind, capitalized } from "./document-words.js";

/** What the modes and their documents read and drive on the builder element. */
export interface ModesAndDocumentsHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  canvasEl: DatumBuilderCanvasElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  documentsSignature: string | undefined;
  wrapEl: HTMLDivElement;
  documentsEl: HTMLDivElement;
  modeActionsEl: HTMLElement;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  modeToken: number;
  showModeSwitchValue: boolean;
  readonly hiddenModes: Set<string>;
  readonly surfaces: Map<BuilderMode, HTMLElement | undefined>;
  readonly surfaceOptions: Map<BuilderMode, CanvasSurfaceOptions | undefined>;
  readonly documentUnsubs: Map<BuilderMode, () => void>;
  readonly documentCounts: Map<BuilderMode, number>;
  readonly formSettingsUnsubs: Map<BuilderMode, () => void>;
  documentMenuOpener: "menu" | undefined;
  workspaceValue: BuilderWorkspace;
  renaming: { mode: BuilderMode; id: string } | undefined;
  formulaFunctionsValue: FormulaFunctionsSource | undefined;
  textLocaleValue: string | undefined;
  textCatalogValue: BuilderTextCatalog | undefined;
  readonly words: BuilderWords;
  overviewEl: DatumBuilderOverviewElement | undefined;
  overviewShown: boolean;
  returningToOverview: boolean;
  overviewAddDown: (() => void) | undefined;
  activating: BuilderMode | undefined;
  reflectingMode: boolean;
  shellWidth: number;
  phone: boolean;
  modeSettingsGroups(): FormPanelModeSettings[];
  setMode(id: string): boolean;
  addFromOverview(mode: BuilderMode, anchor: HTMLElement | undefined, kind?: string): Promise<void>;
  workspaceLabel(id: BuilderWorkspace): string;
  modeLabel(mode: BuilderMode): string;
  availableWorkspaces(): BuilderWorkspace[];
  modeExcluded(modeId: string): boolean;
  formWorkspaceToReturn(): BuilderWorkspace;
  setWorkspace(id: BuilderWorkspace): boolean;
  enterWorkspace(id: BuilderWorkspace, options?: { fromMode?: boolean }): void;
  onOverview(): boolean;
  supersedeActivation(): void;
  endTrying(): void;
  shownDeep(element: Element | undefined): boolean;
  shownFocus(): HTMLElement | undefined;
  rescueFocus(left: { modeId: string; documentId: string | undefined } | undefined): void;
  applyWorkspace(): void;
  readonly activeController: BuilderController;
  closeFileMenu(focusToggle?: boolean): void;
  syncPhone(): void;
  syncTopRow(): void;
  deepActiveElement(): HTMLElement | undefined;
  fitDesignerSoon(): void;
  documentTabs(): Array<{ mode: BuilderMode; document?: BuilderDocument }>;
  modeTabLabel(mode: BuilderMode): string;
  isTabSelected(tab: { mode: BuilderMode; document?: BuilderDocument }): boolean;
  renderDocuments(): void;
  documentMenuEl(): HTMLElement;
  toggleDocumentMenu(): void;
  closeDocumentMenu(): void;
  readonly onWindowClick: (event: MouseEvent) => void;
  removeNoteHtml(mode: BuilderMode, document: BuilderDocument, deleteAttribute: string, keepAttribute: string): string;
  activateMode(mode: BuilderMode, documentId?: string): Promise<void>;
  placeModeActions(mode?: BuilderMode | undefined): void;
  applyShellWidth(): void;
  applyPanelControllers(): void;
  holdInspected(run: () => void, stay?: () => void): boolean;
}

export function addMode(shell: ModesAndDocumentsHost, mode: BuilderMode, options: { before?: string | undefined } = {}): void {
  if (mode.id === PRIMARY_BUILDER_MODE) {
    throw new Error(`"${PRIMARY_BUILDER_MODE}" is the builder's own mode`);
  }
  if (shell.modeMap.has(mode.id)) {
    throw new Error(`A builder mode with the id "${mode.id}" already exists`);
  }
  const before = options.before;
  if (before !== undefined && before !== PRIMARY_BUILDER_MODE && shell.modeMap.has(before)) {
    // The map's order is the bar's: rebuilt with the new mode ahead of the one named.
    const registered = [...shell.modeMap];
    shell.modeMap.clear();
    for (const [id, existing] of registered) {
      if (id === before) {
        shell.modeMap.set(mode.id, mode);
      }
      shell.modeMap.set(id, existing);
    }
  } else {
    shell.modeMap.set(mode.id, mode);
  }
  if (shell.formulaFunctionsValue !== undefined) {
    mode.formulaFunctions = shell.formulaFunctionsValue;
  }
  // The designer a mode loads reads the builder's words through this, live (a mode given its own keeps it).
  mode.textCatalog ??= () => shell.textCatalogValue;
  if (mode.documents) {
    shell.documentCounts.set(mode, mode.documents.list().length);
    shell.documentUnsubs.set(
      mode,
      mode.documents.subscribe(() => {
        const count = mode.documents?.list().length ?? 0;
        const before = shell.documentCounts.get(mode) ?? count;
        shell.documentCounts.set(mode, count);
        // The mode on the page lost its last document: there is nothing of it to
        // edit, so the form comes back. A mode opened with none stays, showing its own empty
        // state, and so does one whose page has the form put away (`workspaces="pdf"`,
        // whose last layout can go).
        if (mode === shell.activeMode && before > 0 && count === 0 && !shell.hiddenModes.has(PRIMARY_BUILDER_MODE)) {
          // Back to the mode's overview, which says there are none and offers New.
          // Focus on the Delete pressed, or already dropped with its menu, lands on the overview.
          const focusHere = shell.deepActiveElement() !== undefined || document.activeElement === null || document.activeElement === document.body;
          shell.returningToOverview = workspaceForMode(mode.id) === shell.workspaceValue;
          returnToForm(shell, mode);
          shell.renderDocuments();
          if (focusHere) {
            shell.rescueFocus(undefined);
          }
          emitDocumentChange(shell);
          return;
        }
        shell.renderDocuments();
        // A document added or removed by any route: the overview's cards follow.
        if (shell.overviewShown) {
          shell.overviewEl?.refresh();
        }
        // The mode moved to another document on its own (an addition, a removal): the
        // panels follow its controller.
        if (mode === shell.activeMode) {
          shell.applyPanelControllers();
        }
      })
    );
  }
  if (mode.formSettings) {
    shell.formSettingsUnsubs.set(
      mode,
      mode.formSettings.subscribe(() => applyModeSettings(shell))
    );
    applyModeSettings(shell);
  }
  shell.renderDocuments();
  shell.applyWorkspace();
  // A PDF mode arriving takes over Try it's Preview PDF: an open panel says so.
  shell.canvasEl?.tryRefresh();
  if (shell.wrapEl && shell.getAttribute("mode") === mode.id) {
    shell.setMode(mode.id);
  }
}

export function removeMode(shell: ModesAndDocumentsHost, id: string): void {
  if (id === PRIMARY_BUILDER_MODE) {
    throw new Error(`"${PRIMARY_BUILDER_MODE}" is the builder's own mode`);
  }
  const mode = shell.modeMap.get(id);
  if (!mode) {
    return;
  }
  if (mode === shell.activeMode) {
    returnToForm(shell, mode);
  } else if (mode === shell.activating) {
    shell.supersedeActivation();
  }
  shell.modeMap.delete(id);
  shell.surfaces.delete(mode);
  shell.surfaceOptions.delete(mode);
  shell.documentUnsubs.get(mode)?.();
  shell.documentUnsubs.delete(mode);
  shell.documentCounts.delete(mode);
  const settingsUnsub = shell.formSettingsUnsubs.get(mode);
  if (settingsUnsub) {
    settingsUnsub();
    shell.formSettingsUnsubs.delete(mode);
    applyModeSettings(shell);
  }
  mode.dispose?.();
  // The mode's workspace goes with it: its overview, if on the page, gives way to the form's last workspace.
  if (!shell.availableWorkspaces().includes(shell.workspaceValue)) {
    shell.enterWorkspace(shell.formWorkspaceToReturn(), { fromMode: true });
  }
  shell.renderDocuments();
  shell.applyWorkspace();
  // The PDF mode going takes its Preview PDF out of an open Try it panel.
  shell.canvasEl?.tryRefresh();
}

/**
 * Takes `mode`, the one on the page, down and puts the form back — at once, not through the
 * unsaved-edits guard: the host removed the mode, or the mode's last document went (and
 * with it anything drafted on it).
 */
export function returnToForm(shell: ModesAndDocumentsHost, mode: BuilderMode): void {
  shell.endTrying();
  shell.modeToken += 1;
  const superseded = shell.activating;
  shell.activating = undefined;
  setDocumentFaceBusy(shell, false);
  mode.deactivate?.();
  detachModeChrome(shell, mode);
  shell.activeMode = shell.modeMap.get(PRIMARY_BUILDER_MODE)!;
  takeDownSuperseded(shell, superseded);
  if (shell.wrapEl) {
    shell.applyPanelControllers();
    applySurface(shell, undefined);
    delete shell.wrapEl.dataset.mode;
  }
  reflectMode(shell);
  shell.dispatchEvent(
    new CustomEvent<BuilderModeChangeDetail>("builder-mode-change", {
      detail: { mode: PRIMARY_BUILDER_MODE, previous: mode.id },
      bubbles: true,
      composed: true
    })
  );
}

/** Every mode's rows for the Form panel, in the bar's order. */
export function modeSettingsGroups(shell: ModesAndDocumentsHost): FormPanelModeSettings[] {
  const groups: FormPanelModeSettings[] = [];
  for (const mode of shell.modeMap.values()) {
    if (mode.id !== PRIMARY_BUILDER_MODE && mode.formSettings) {
      const readOnlyRows = mode.formSettings.readOnlyRows?.() ?? [];
      groups.push({
        mode: mode.id,
        title: mode.formSettings.title,
        rows: mode.formSettings.rows(),
        ...(readOnlyRows.length > 0 ? { readOnlyRows } : {})
      });
    }
  }
  return groups;
}

/** Hands the Form panel the modes' rows as they stand; it draws them on the form's own tab. */
export function applyModeSettings(shell: ModesAndDocumentsHost): void {
  if (shell.formSettingsEl) {
    shell.formSettingsEl.modeSettings = shell.modeSettingsGroups();
  }
}

export function setMode(shell: ModesAndDocumentsHost, id: string): boolean {
  const mode = shell.modeMap.get(id);
  if (!mode) {
    throw new Error(`No builder mode has the id "${id}"`);
  }
  if (mode === shell.activeMode) {
    // The mode already on the page is the author's choice: a switch still activating gives way to it.
    shell.supersedeActivation();
    return true;
  }
  // An excluded workspace is never entered, and its chunk never fetched.
  if (shell.modeExcluded(id)) {
    return false;
  }
  // A designer with nothing to design opens on its overview instead, which offers New.
  const workspace = workspaceForMode(id);
  if (workspace && mode.documents && mode.documents.list().length === 0 && !shell.hiddenModes.has(PRIMARY_BUILDER_MODE)) {
    return shell.setWorkspace(workspace);
  }
  return shell.activeMode.controller.requestLeave(() => {
    void shell.activateMode(mode);
  });
}

export function selectDocument(shell: ModesAndDocumentsHost, modeId: string, documentId: string): boolean {
  const mode = shell.modeMap.get(modeId);
  if (!mode) {
    throw new Error(`No builder mode has the id "${modeId}"`);
  }
  if (shell.modeExcluded(modeId)) {
    return false;
  }
  if (mode !== shell.activeMode) {
    return shell.activeMode.controller.requestLeave(() => {
      void shell.activateMode(mode, documentId);
    });
  }
  if (!mode.documents || mode.documents.selectedId() === documentId) {
    // The document already on the page, as setMode's mode: a switch still activating gives way to it.
    shell.supersedeActivation();
    return true;
  }
  return mode.controller.requestLeave(() => {
    void moveToDocument(shell, mode, documentId);
  });
}

/**
 * A new document (the palette's, a host's `newDocument`): the mode's own add flow (a popover,
 * a dialog). With the mode on the page it is anchored on the document label. A journey or a
 * layout otherwise starts from its workspace's overview, as that overview's New
 * does, once the active controller's unsaved edits are dealt with. Another mode moves the
 * page to it first, its chrome being up only while it is active; the label is looked up when
 * the flow starts, since the switch redraws it.
 */
export function addDocument(shell: ModesAndDocumentsHost, mode: BuilderMode, kind?: string): void {
  const add = mode.documents?.add;
  if (!add || shell.modeExcluded(mode.id)) {
    return;
  }
  if (mode === shell.activeMode) {
    // The new document is selected once made: unsaved edits on the one on the page are settled first.
    mode.controller.requestLeave(() => {
      if (shell.activeMode === mode) {
        void add(addAnchor(shell), kind);
      }
    });
    return;
  }
  // A designer's mode adds from its overview: the workspace's overview, the flow over it.
  const workspace = workspaceForMode(mode.id);
  if (workspace && shell.availableWorkspaces().includes(workspace) && !shell.hiddenModes.has(PRIMARY_BUILDER_MODE)) {
    shell.activeController.requestLeave(() => {
      // The host may have removed the mode, and its workspace with it, while the prompt held the add.
      if (shell.modeMap.get(mode.id) !== mode || !shell.availableWorkspaces().includes(workspace)) {
        return;
      }
      shell.enterWorkspace(workspace);
      void shell.addFromOverview(mode, undefined, kind);
    });
    return;
  }
  shell.activeMode.controller.requestLeave(() => {
    void shell.activateMode(mode).then(() => {
      if (shell.activeMode === mode) {
        void add(addAnchor(shell), kind);
      }
    });
  });
}

/**
 * An overview's New: the mode's add flow over the overview, the form still the
 * page's mode. Only the mode's overlays and styles go up for it. The designer opens on the
 * document made; a flow left with nothing made leaves the overview as it was.
 */
export async function addFromOverview(shell: ModesAndDocumentsHost, mode: BuilderMode, anchor: HTMLElement | undefined, kind?: string): Promise<void> {
  const documents = mode.documents;
  if (!documents?.add) {
    return;
  }
  if (mode === shell.activeMode) {
    void documents.add(anchor, kind);
    return;
  }
  try {
    await documents.prepareAdd?.();
  } catch {
    // The flow reports its own failure to load when it starts.
  }
  if (mode === shell.activeMode || shell.modeMap.get(mode.id) !== mode) {
    return;
  }
  shell.overviewAddDown?.();
  const overlays = mode.overlays ?? [];
  const stylePart = `mode-add:${mode.id}`;
  shell.rootNode.append(...overlays);
  setRootStyles(shell.rootNode, stylePart, mode.styles);
  for (const overlay of overlays) {
    if (shell.shellWidth > 0) {
      overlay.style.setProperty("--db-shell-w", `${shell.shellWidth}px`);
    }
  }
  let ended = false;
  // A mode that never calls onEnd still opens its new document: the list gains it.
  const known = new Set(documents.list().map((entry) => entry.id));
  const unsubscribe = documents.subscribe(() => {
    const made = documents.list().find((entry) => !known.has(entry.id));
    if (made) {
      end(made.id);
    }
  });
  const down = (): void => {
    unsubscribe();
    if (shell.overviewAddDown === down) {
      shell.overviewAddDown = undefined;
    }
    setRootStyles(shell.rootNode, stylePart, undefined);
    // Once the mode is on the page its chrome is its own again.
    if (shell.activeMode !== mode) {
      for (const overlay of overlays) {
        overlay.remove();
      }
    }
  };
  shell.overviewAddDown = down;
  const end = (documentId: string | undefined): void => {
    if (ended) {
      return;
    }
    ended = true;
    down();
    if (documentId !== undefined && shell.modeMap.get(mode.id) === mode) {
      // On an overview the form holds no unapplied draft (entering the workspace asked), so nothing is at stake.
      void shell.activateMode(mode, documentId);
    }
  };
  try {
    await documents.add(anchor, kind, { fromOverview: true, onEnd: end });
  } catch {
    end(undefined);
  }
}

/** Where a new document's popover opens: under the document label, the bar's centre, at every width. */
export function addAnchor(shell: ModesAndDocumentsHost): HTMLElement | undefined {
  return shell.rootNode.querySelector<HTMLElement>("[data-document-face]") ?? undefined;
}

/** A mode's name: its workspace's words for the form and the designers, else the mode's own label. */
export function modeLabel(shell: ModesAndDocumentsHost, mode: BuilderMode): string {
  if (mode.id === PRIMARY_BUILDER_MODE) {
    return shell.workspaceLabel("form");
  }
  const workspace = workspaceForMode(mode.id);
  return workspace ? shell.workspaceLabel(workspace) : mode.label;
}

/**
 * A switch still activating gives way to a choice made since: it lands nothing when its turn
 * comes, and its mode is taken down ({@link takeDownSuperseded}).
 */
export function supersedeActivation(shell: ModesAndDocumentsHost): void {
  const superseded = shell.activating;
  if (superseded === undefined) {
    return;
  }
  shell.activating = undefined;
  shell.modeToken += 1;
  setDocumentFaceBusy(shell, false);
  takeDownSuperseded(shell, superseded);
}

/**
 * Deactivates `mode`, whose switch gave way to another choice or failed: what its `activate`
 * set up (a designer hearing the form's edits as made on its page, its listener on the shell)
 * must not stay while another mode is on the page. Asked as soon as the switch gives way, and
 * again once its `activate` settles, for what it set up after that. The mode on the page, and
 * one a newer switch is activating again, are left as they are.
 */
export function takeDownSuperseded(shell: ModesAndDocumentsHost, mode: BuilderMode | undefined): void {
  if (mode !== undefined && mode !== shell.activeMode && mode !== shell.activating) {
    mode.deactivate?.();
  }
}

/**
 * Runs a document action held behind the unsaved-edits prompt, when the author answers it, only
 * while its mode is still registered: the host may have removed (and disposed) the mode meanwhile.
 */
export function whileRegistered(shell: ModesAndDocumentsHost, mode: BuilderMode, run: () => void): void {
  if (shell.modeMap.get(mode.id) === mode) {
    run();
  }
}

/** The drawer's options for the document on the page: the bar's document menu, on a phone. */
export function runPhoneDocumentAction(shell: ModesAndDocumentsHost, action: string): void {
  const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
  const documents = active?.document ? active.mode.documents : undefined;
  if (!active?.document || !documents) {
    return;
  }
  const mode = active.mode;
  const id = active.document.id;
  switch (action) {
    case "rename":
      // The rename box takes the top row while it is up (the phone's CSS shows it there).
      shell.renaming = { mode, id };
      shell.renderDocuments();
      return;
    case "duplicate":
      mode.controller.requestLeave(() => whileRegistered(shell, mode, () => documents.duplicate?.(id)));
      return;
    case "default":
      documents.setDefault?.(id);
      return;
    case "move-up":
    case "move-down":
      documents.move?.(id, action === "move-up" ? -1 : 1);
      return;
    case "remove":
      mode.controller.requestLeave(() => whileRegistered(shell, mode, () => documents.remove?.(id)));
      return;
    default:
      return;
  }
}

/**
 * The tabs the bar shows, in order: each mode's documents, or the mode itself. Hidden modes,
 * and the modes of an excluded workspace, are left out.
 */
export function documentTabs(shell: ModesAndDocumentsHost): Array<{ mode: BuilderMode; document?: BuilderDocument }> {
  const tabs: Array<{ mode: BuilderMode; document?: BuilderDocument }> = [];
  for (const mode of shell.modeMap.values()) {
    if (shell.hiddenModes.has(mode.id) || shell.modeExcluded(mode.id)) {
      continue;
    }
    const list = mode.documents?.list() ?? [];
    if (list.length > 0) {
      for (const document of list) {
        tabs.push({ mode, document });
      }
    } else {
      // A mode without documents is one entry, its label — so is one whose list is empty,
      // which is still a place to go, and names the face while it is on the page.
      tabs.push({ mode });
    }
  }
  return tabs;
}

/**
 * What a mode's own tab says. The builder's own tree is the *form*, so its tab carries the
 * form's title — an author with a form and three PDF layouts on the bar reads four document
 * names, not "Form" and three. The title is taken drafted, so the tab follows what is being
 * typed the way the canvas does, and falls back to the mode's label while the form has no
 * title yet. Another mode's tab keeps its own label.
 */
export function modeTabLabel(shell: ModesAndDocumentsHost, mode: BuilderMode): string {
  if (mode.id !== PRIMARY_BUILDER_MODE) {
    return shell.modeLabel(mode);
  }
  const controller = mode.controller;
  // The drafted title is a string in the default language; the tab words it for the preview language.
  const drafted = controller.draftProperty(controller.rootId(), "title");
  const title =
    typeof drafted === "string" && drafted.length > 0
      ? resolveText(drafted, addressOf.form("title"), controller.currentLocale(), { translations: controller.translations(), catalog: controller.translationCatalog() })
      : "";
  return title.trim().length > 0 ? title.trim() : shell.modeLabel(mode);
}

export function isTabSelected(shell: ModesAndDocumentsHost, tab: { mode: BuilderMode; document?: BuilderDocument }): boolean {
  if (tab.mode !== shell.activeMode) {
    return false;
  }
  return tab.document === undefined || tab.document.id === tab.mode.documents?.selectedId();
}

export function renderDocuments(shell: ModesAndDocumentsHost): void {
  const container = shell.documentsEl;
  if (!container) {
    return;
  }
  const tabs = shell.documentTabs();
  const active = tabs.find((tab) => shell.isTabSelected(tab));
  const hidden = !shell.showModeSwitchValue || !active;
  // A page that lays out its own switch (showModeSwitch off) still gets the way back out of a designer: only the document's face goes.
  const backOnly = hidden && !!active && isDesignerWorkspace(shell.workspaceValue) && !shell.onOverview();
  const documents = active?.document ? active.mode.documents : undefined;
  const hasOptions = !!documents && !!(documents.rename || documents.duplicate || documents.remove || documents.setDefault || documents.move);
  /*
   * The form's label carries the form's title, so this runs on every controller change —
   * every keystroke of a property edit among them. Repaint only when something the label
   * shows moved, as the outline does: rebuilding it under an author mid-rename
   * would take the caret with it.
   */
  const signature = JSON.stringify([
    hidden,
    backOnly,
    hasOptions,
    shell.renaming ? [shell.renaming.mode.id, shell.renaming.id] : null,
    active
      ? [active.mode.id, active.document?.id ?? null, active.document?.label ?? shell.modeTabLabel(active.mode), active.document?.isDefault ?? null, active.document?.badge ?? null]
      : null,
    shell.textLocaleValue ?? null
  ]);
  if (signature === shell.documentsSignature) {
    return;
  }
  shell.documentsSignature = signature;
  container.hidden = hidden && !backOnly;
  const wrap = container.querySelector<HTMLElement>("[data-document-picker-wrap]")!;
  wrap.hidden = hidden;
  const activeLabel = active ? (active.document?.label ?? shell.modeTabLabel(active.mode)) : "";
  // Rename edits the document on the page (the menu is its), in the label's place.
  const renaming = !!shell.renaming && !!active?.document && shell.renaming.mode === active.mode && shell.renaming.id === active.document.id;
  if (shell.renaming && !renaming) {
    shell.renaming = undefined;
  }
  if (!hasOptions && shell.documentMenuOpener === "menu") {
    shell.closeDocumentMenu();
  }
  // The words for the document on the page are its mode's: "Layout name", "Journey options" — or the document's own word.
  const activeNoun = capitalized(active ? documentNoun(active.mode, active.document, shell.words) : shell.words.text("shell.doc.noun"));
  // A mode with no document yet is named by its label alone ("Journeys"): there is no document to have a kind.
  const kind = active && (active.document || active.mode.id === PRIMARY_BUILDER_MODE) ? documentKind(active.mode, active.document, shell.words) : "";
  // A badge that only repeats the kind (say, a "Journey" badge on a journey) is said once, as the kind.
  const badge = active?.document?.badge?.trim();
  const badges = [...(active?.document?.isDefault === true ? [shell.words.text("shell.doc.default")] : []), ...(badge && badge !== kind ? [badge] : [])];
  const inner = `<span class="document-face-name" data-document-picker-name title="${escapeHtml(activeLabel)}">${escapeHtml(activeLabel)}</span>${kind ? `<span class="document-face-type" data-document-kind title="${escapeHtml(kind)}">${escapeHtml(kind)}</span>` : ""}${badges
      .map((badge) => `<span class="document-face-badge" title="${escapeHtml(badge)}">${escapeHtml(badge)}</span>`)
      .join("")}`;
  const open = shell.documentMenuOpener === "menu" && !shell.documentMenuEl().hidden;
  wrap.innerHTML = renaming
    ? `<input class="document-rename" data-document-rename value="${escapeHtml(activeLabel)}" aria-label="${escapeHtml(shell.words.text("shell.doc.name", { noun: activeNoun }))}" />`
    : hasOptions
      ? `<button type="button" class="document-face" data-document-face data-document-menu aria-haspopup="menu" aria-expanded="${open}" title="${escapeHtml(shell.words.text("shell.doc.options", { noun: activeNoun }))}">${inner}</button>`
      : `<span class="document-face" data-document-face title="${escapeHtml(activeLabel)}">${inner}</span>`;
  if (renaming) {
    const box = wrap.querySelector<HTMLInputElement>("[data-document-rename]");
    box?.focus();
    box?.select();
  }
  shell.syncTopRow();
}

/** Marks the label busy while a switch is under way; the repaint that follows a success clears it. */
export function setDocumentFaceBusy(shell: ModesAndDocumentsHost, busy: boolean): void {
  const face = shell.rootNode?.querySelector<HTMLElement>("[data-document-face]");
  if (busy) {
    face?.setAttribute("aria-busy", "true");
  } else {
    face?.removeAttribute("aria-busy");
  }
}

export function documentMenuEl(shell: ModesAndDocumentsHost): HTMLElement {
  return shell.documentsEl.querySelector<HTMLElement>("[data-document-menu-popover]")!;
}

export function toggleDocumentMenu(shell: ModesAndDocumentsHost): void {
  const menu = shell.documentMenuEl();
  if (!menu.hidden) {
    shell.closeDocumentMenu();
    return;
  }
  shell.closeFileMenu();
  const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
  const documents = active?.document ? active.mode.documents : undefined;
  if (!active?.document || !documents) {
    return;
  }
  const item = (action: string, label: string, disabled = false, describedBy?: string): string =>
    `<button type="button" class="menu-item" role="menuitem" data-document-action="${action}"${disabled ? " disabled" : ""}${describedBy ? ` aria-describedby="${describedBy}"` : ""}>${label}</button>`;
  // Where the document stands among its mode's: Move up and Move down are off at the ends.
  const place = documents.move ? documents.list().findIndex((document) => document.id === active.document!.id) : -1;
  const count = documents.move ? documents.list().length : 0;
  // Its place, read with each move item: the menu comes back after a move with focus on the
  // item again, so a screen reader hears where the document now stands.
  const placeNote =
    documents.move && place >= 0
      ? `<span id="document-place-note" data-document-place hidden>${escapeHtml(shell.words.text("shell.doc.place", { name: active.document.label, noun: documentNoun(active.mode, active.document, shell.words), place: place + 1, count }))}</span>`
      : "";
  menu.setAttribute("role", "menu");
  menu.innerHTML = [
    documents.rename ? item("rename", escapeHtml(shell.words.text("shell.doc.rename"))) : "",
    documents.duplicate ? item("duplicate", escapeHtml(shell.words.text("shell.doc.duplicate"))) : "",
    documents.move ? item("move-up", escapeHtml(shell.words.text("shell.doc.moveUp")), place <= 0, placeNote ? "document-place-note" : undefined) : "",
    documents.move ? item("move-down", escapeHtml(shell.words.text("shell.doc.moveDown")), place < 0 || place >= count - 1, placeNote ? "document-place-note" : undefined) : "",
    documents.setDefault ? item("default", escapeHtml(shell.words.text("shell.doc.setDefault")), active.document.isDefault === true) : "",
    documents.remove ? item("remove", escapeHtml(shell.words.text("shell.doc.delete"))) : "",
    placeNote
  ].join("");
  menu.setAttribute("aria-label", shell.words.text("shell.doc.options", { noun: capitalized(documentNoun(active.mode, active.document, shell.words)) }));
  menu.hidden = false;
  shell.documentMenuOpener = "menu";
  shell.rootNode.querySelector<HTMLElement>("[data-document-menu]")?.setAttribute("aria-expanded", "true");
  menu.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  window.addEventListener("click", shell.onWindowClick);
}

export function closeDocumentMenu(shell: ModesAndDocumentsHost): void {
  const menu = shell.documentMenuEl();
  if (!menu || menu.hidden) {
    return;
  }
  menu.hidden = true;
  menu.innerHTML = "";
  shell.rootNode.querySelector<HTMLElement>("[data-document-menu]")?.setAttribute("aria-expanded", "false");
  shell.documentMenuOpener = undefined;
  window.removeEventListener("click", shell.onWindowClick);
}

export function runDocumentAction(shell: ModesAndDocumentsHost, button: HTMLElement): void {
  const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
  const documents = active?.document ? active.mode.documents : undefined;
  if (!active?.document || !documents) {
    shell.closeDocumentMenu();
    return;
  }
  const mode = active.mode;
  const id = active.document.id;
  switch (button.dataset.documentAction) {
    case "rename":
      shell.closeDocumentMenu();
      shell.renaming = { mode, id };
      shell.renderDocuments();
      return;
    case "duplicate":
      shell.closeDocumentMenu();
      // The copy is selected once made: unsaved edits on the original are settled first.
      mode.controller.requestLeave(() => whileRegistered(shell, mode, () => documents.duplicate?.(id)));
      return;
    case "default":
      shell.closeDocumentMenu();
      documents.setDefault?.(id);
      return;
    case "move-up":
    case "move-down": {
      const action = button.dataset.documentAction;
      shell.closeDocumentMenu();
      documents.move?.(id, action === "move-up" ? -1 : 1);
      // The menu comes back on the same item, so a document can go several places in a row,
      // from the keyboard too. At an end the item is off, and focus takes the other move item
      // rather than the first one on — a repeated Enter there would start a rename.
      shell.toggleDocumentMenu();
      const opposite = action === "move-up" ? "move-down" : "move-up";
      const menu = shell.documentMenuEl();
      (
        menu.querySelector<HTMLElement>(`[data-document-action="${action}"]:not([disabled])`) ??
        menu.querySelector<HTMLElement>(`[data-document-action="${opposite}"]:not([disabled])`)
      )?.focus();
      return;
    }
    case "remove": {
      // Undo brings a removed document back (one step of the form's history), so the menu asks
      // in place, as every such confirmation does: the warning note, Cancel first.
      if (button.dataset.confirm === undefined) {
        const menu = shell.documentMenuEl();
        menu.removeAttribute("role");
        menu.removeAttribute("aria-label");
        menu.innerHTML = shell.removeNoteHtml(mode, active.document, "data-document-action=\"remove\"", "data-document-remove-keep");
        menu.querySelector<HTMLElement>("[data-document-remove-keep]")?.focus();
        return;
      }
      shell.closeDocumentMenu();
      mode.controller.requestLeave(() => whileRegistered(shell, mode, () => documents.remove?.(id)));
      return;
    }
    default:
      shell.closeDocumentMenu();
  }
}

/** The inline confirmation of a document's removal: what goes, then Cancel and Delete (the second carries `data-confirm`). */
export function removeNoteHtml(shell: ModesAndDocumentsHost, mode: BuilderMode, document: BuilderDocument, deleteAttribute: string, keepAttribute: string): string {
  const title = escapeHtml(shell.words.text("shell.doc.deleteNamed", { name: document.label }));
  return `<div class="note confirm" data-tone="warning" role="group" aria-label="${title}" aria-describedby="doc-remove-why" data-remove-note>
        <p><strong>${title}</strong></p>
        <p id="doc-remove-why">${escapeHtml(shell.words.text("shell.doc.deleteNote", { noun: documentNoun(mode, document, shell.words) }))}</p>
        <div class="confirm-actions">
          <button type="button" class="btn small" ${keepAttribute}>${escapeHtml(shell.words.text("common.cancel"))}</button>
          <button type="button" class="btn small danger" ${deleteAttribute} data-confirm>${escapeHtml(shell.words.text("common.delete"))}</button>
        </div>
      </div>`;
}

/**
 * Focus after a rename box goes (Enter, Escape): the document's label it stood in for, or on a
 * phone, where the label is not drawn, the back title (else Menu).
 */
export function focusDocumentLabel(shell: ModesAndDocumentsHost): void {
  const target = shell.phone
    ? [shell.rootNode.querySelector<HTMLElement>("[data-document-back]"), shell.rootNode.querySelector<HTMLElement>("[data-menu-open]")].find(
        (candidate): candidate is HTMLElement => !!candidate && shell.shownDeep(candidate)
      )
    : (shell.rootNode.querySelector<HTMLElement>("button[data-document-face]") ?? undefined);
  target?.focus({ preventScroll: true });
}

export function commitRename(shell: ModesAndDocumentsHost, value: string): void {
  const renaming = shell.renaming;
  if (!renaming) {
    return;
  }
  shell.renaming = undefined;
  const name = value.trim();
  const current = renaming.mode.documents?.list().find((document) => document.id === renaming.id);
  if (current && name !== "" && name !== current.label) {
    renaming.mode.documents?.rename?.(renaming.id, name);
  }
  shell.renderDocuments();
}

/** Mirrors the mode on the page onto the `mode` attribute. */
export function reflectMode(shell: ModesAndDocumentsHost): void {
  if (shell.getAttribute("mode") !== shell.activeMode.id) {
    shell.reflectingMode = true;
    try {
      shell.setAttribute("mode", shell.activeMode.id);
    } finally {
      shell.reflectingMode = false;
    }
  }
  // The workspace follows a mode change from anywhere: the dropdown, setMode, the
  // mode attribute, a host's removeMode. A designer's mode has its own workspace; the
  // form is the others', except on an overview, where the form is on the page by design.
  const designer = workspaceForMode(shell.activeMode.id);
  if (designer && shell.workspaceValue !== designer) {
    shell.enterWorkspace(designer, { fromMode: true });
  } else if (shell.activeMode.id === PRIMARY_BUILDER_MODE && isDesignerWorkspace(shell.workspaceValue) && !shell.returningToOverview) {
    shell.enterWorkspace(shell.formWorkspaceToReturn(), { fromMode: true });
  }
  shell.returningToOverview = false;
  // The designer's way back to its overview, and the overview itself, follow the mode.
  shell.applyWorkspace();
  // A phone draws a designer's page to its width.
  if (shell.phone && shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    shell.fitDesignerSoon();
  }
}

export function modeContext(shell: ModesAndDocumentsHost, mode: BuilderMode): BuilderModeContext {
  return {
    host: shell,
    root: shell.rootNode,
    showCanvasSurface: (surface, options) => {
      shell.surfaces.set(mode, surface);
      shell.surfaceOptions.set(mode, options);
      if (shell.activeMode === mode) {
        applySurface(shell, surface);
        // Whether the surface takes Try it moves the phone's Try it button and drawer rows.
        shell.syncPhone();
      }
    },
    // A mode's own move away from what the inspector edits on another controller.
    holdForInspector: (run) => (shell.activeMode === mode ? shell.holdInspected(run) : (run(), true))
  };
}

/**
 * Switches to `mode`: its own `activate` first (the tab shows busy; a failure leaves the
 * page as it was), then, when asked, the mode's document; then the old mode's chrome comes
 * down, the panels are re-pointed and the new mode's chrome goes up. A newer switch
 * supersedes one still activating; a mode whose switch is superseded or fails is deactivated
 * again, so it is never left active off the page.
 */
export async function activateMode(shell: ModesAndDocumentsHost, mode: BuilderMode, documentId?: string): Promise<void> {
  // A switch held behind the unsaved-edits prompt runs when it is answered: the host may have
  // removed (and disposed) the mode meanwhile, and a removed mode is never put on the page.
  // Nor is the mode of a workspace left out (`features`, `hidden-workspaces`), even since.
  if (shell.modeMap.get(mode.id) !== mode || shell.modeExcluded(mode.id)) {
    return;
  }
  shell.endTrying();
  const token = (shell.modeToken += 1);
  const previous = shell.activeMode;
  const superseded = shell.activating;
  shell.activating = mode;
  takeDownSuperseded(shell, superseded);
  // Focus on what the author pressed (a card's Open, "‹ Journeys") is put somewhere drawn once the switch lands.
  const hadFocus = shell.shownFocus() !== undefined;
  const left = previous.documents ? { modeId: previous.id, documentId: previous.documents.selectedId() } : undefined;
  setDocumentFaceBusy(shell, true);
  try {
    await mode.activate?.(modeContext(shell, mode));
    if (documentId !== undefined && mode.documents && mode.documents.selectedId() !== documentId) {
      await mode.documents.select(documentId);
    }
  } catch (error) {
    if (token === shell.modeToken) {
      shell.activating = undefined;
      setDocumentFaceBusy(shell, false);
      shell.dispatchEvent(
        new CustomEvent<BuilderModeErrorDetail>("builder-mode-error", { detail: { mode: mode.id, error }, bubbles: true, composed: true })
      );
    }
    // Its `activate` may have run some way, or all the way before the document failed.
    takeDownSuperseded(shell, mode);
    return;
  }
  if (token !== shell.modeToken) {
    takeDownSuperseded(shell, mode);
    return;
  }
  // Try it pressed while the mode activated ends before the panels move.
  shell.endTrying();
  shell.activating = undefined;
  setDocumentFaceBusy(shell, false);
  previous.deactivate?.();
  detachModeChrome(shell, previous);
  shell.activeMode = mode;
  shell.applyPanelControllers();
  attachModeChrome(shell, mode);
  applySurface(shell, shell.surfaces.get(mode));
  if (mode.id === PRIMARY_BUILDER_MODE) {
    delete shell.wrapEl.dataset.mode;
  } else {
    shell.wrapEl.dataset.mode = mode.id;
  }
  reflectMode(shell);
  shell.renderDocuments();
  if (hadFocus) {
    shell.rescueFocus(left);
  }
  shell.dispatchEvent(
    new CustomEvent<BuilderModeChangeDetail>("builder-mode-change", {
      detail: { mode: mode.id, previous: previous.id },
      bubbles: true,
      composed: true
    })
  );
  emitDocumentChange(shell);
}

/** Moves the active mode to another of its documents; the tab shows busy meanwhile. */
export async function moveToDocument(shell: ModesAndDocumentsHost, mode: BuilderMode, documentId: string): Promise<void> {
  // As activateMode: a move held behind the prompt opens nothing in a mode removed meanwhile.
  if (shell.modeMap.get(mode.id) !== mode) {
    return;
  }
  shell.endTrying();
  const token = (shell.modeToken += 1);
  // A mode switch still activating is superseded by this move.
  const superseded = shell.activating;
  shell.activating = undefined;
  takeDownSuperseded(shell, superseded);
  setDocumentFaceBusy(shell, true);
  try {
    await mode.documents?.select(documentId);
  } catch (error) {
    if (token === shell.modeToken) {
      setDocumentFaceBusy(shell, false);
      shell.dispatchEvent(
        new CustomEvent<BuilderModeErrorDetail>("builder-mode-error", { detail: { mode: mode.id, error }, bubbles: true, composed: true })
      );
    }
    return;
  }
  if (token !== shell.modeToken || mode !== shell.activeMode) {
    return;
  }
  // Try it pressed while the document loaded ends before the panels move.
  shell.endTrying();
  setDocumentFaceBusy(shell, false);
  shell.applyPanelControllers();
  shell.renderDocuments();
  emitDocumentChange(shell);
}

export function emitDocumentChange(shell: ModesAndDocumentsHost): void {
  shell.dispatchEvent(
    new CustomEvent<BuilderDocumentChangeDetail>("builder-document-change", {
      detail: { mode: shell.activeMode.id, document: shell.activeMode.documents?.selectedId() },
      bubbles: true,
      composed: true
    })
  );
}

/**
 * Where the active mode's controls go: a `data-segmented` child (the mode's views,
 * navigation) on the bar, in the shell's pill; every other one (its worded actions) in the
 * canvas's toolbar. On a phone, whose canvas has no toolbar, every one stays in the bar's
 * group, which the menu drawer takes.
 */
export function placeModeActions(shell: ModesAndDocumentsHost, mode: BuilderMode | undefined = shell.activeMode): void {
  const host = shell.modeActionsEl;
  if (!host || !mode) {
    return;
  }
  const toCanvas: HTMLElement[] = [];
  for (const control of mode.barActions ?? []) {
    control.removeAttribute("slot");
    if (control instanceof HTMLButtonElement) {
      control.classList.add("bar-btn");
    }
    if (control.hasAttribute("data-segmented")) {
      control.classList.add("bar-seg");
      for (const button of control.querySelectorAll("button")) {
        button.classList.add("bar-btn");
      }
    } else if (!shell.phone) {
      toCanvas.push(control);
      continue;
    }
    // Moves only what is not already home: re-inserting a focused button would blur it.
    if (control.parentElement !== host) {
      host.append(control);
    }
  }
  shell.canvasEl?.setModeActions(toCanvas, shell.modeLabel(mode));
}

/** Puts the mode's controls away again, from the bar and the canvas's toolbar. */
export function detachModeActions(shell: ModesAndDocumentsHost, mode: BuilderMode): void {
  shell.canvasEl?.setModeActions([]);
  for (const control of mode.barActions ?? []) {
    control.remove();
  }
}

export function attachModeChrome(shell: ModesAndDocumentsHost, mode: BuilderMode): void {
  shell.placeModeActions(mode);
  for (const overlay of mode.overlays ?? []) {
    shell.rootNode.append(overlay);
  }
  shell.applyShellWidth();
  if (mode.styles) {
    setRootStyles(shell.rootNode, `mode:${mode.id}`, mode.styles);
  }
}

export function detachModeChrome(shell: ModesAndDocumentsHost, mode: BuilderMode): void {
  detachModeActions(shell, mode);
  for (const overlay of mode.overlays ?? []) {
    overlay.remove();
  }
  setRootStyles(shell.rootNode, `mode:${mode.id}`, undefined);
}

/** Shows a mode's surface on the canvas in the sheet's place, or the sheet again. */
export function applySurface(shell: ModesAndDocumentsHost, surface: HTMLElement | undefined): void {
  if (!shell.canvasEl) {
    return;
  }
  // The mode's stylesheet goes with the surface: the canvas panel's shadow root is not
  // reached by the copy in this shell's root.
  shell.canvasEl.showSurface(surface, shell.activeMode.styles, shell.surfaceOptions.get(shell.activeMode));
  shell.wrapEl.toggleAttribute("data-surface", surface !== undefined);
}
