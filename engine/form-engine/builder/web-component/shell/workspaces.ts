/**
 * Switching workspaces: which ones the bar offers, entering one (held by the unsaved-edits
 * prompt when the author asks, at once when a mode or the host does), the counts on the tabs,
 * the Languages workspace's hand-off and how the wrap and the attribute follow the workspace on
 * the page. Functions over the builder element, which keeps the workspace state.
 */
import type { BuilderWords } from "../../logic/builder-texts.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode } from "../builder-modes.js";
import type { DatumBuilderFormPanelElement, DatumBuilderPropertiesElement } from "../builder-panels.js";
import type { DatumBuilderChromePanelElement } from "../builder-chrome-panel.js";
import type { DatumBuilderVariablesPanelElement } from "../builder-variables-panel.js";
import type { BuilderLanguagesGotoDetail, DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel } from "./element-types.js";
import {
  type BuilderWorkspace,
  type FormWorkspace,
  isDesignerWorkspace,
  workspaceForMode,
  type BuilderWorkspaceChangeDetail,
  isWorkspace
} from "./workspace-ids.js";
import { SHELL_PANELS, WORKSPACE_DEFAULT_PANEL } from "./strip-panels.js";

/** What switching workspaces reads and drives on the builder element. */
export interface WorkspacesHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelEl: DatumBuilderChromePanelElement | undefined;
  variablesPanelEl: DatumBuilderVariablesPanelElement | undefined;
  wrapEl: HTMLDivElement;
  activeMode: BuilderMode;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  lastFormWorkspace: FormWorkspace;
  readonly workspacePanels: Map<BuilderWorkspace, DatumBuilderPanel | undefined>;
  workspaceProblemsValue: Partial<Record<BuilderWorkspace, number>>;
  logicEl: DatumBuilderLogicElement | undefined;
  readonly words: BuilderWords;
  overviewShown: boolean;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  phone: boolean;
  workspaceLabel(id: BuilderWorkspace): string;
  applyWorkspaceCounts(): void;
  availableWorkspaces(): BuilderWorkspace[];
  languagesFocus: BuilderLanguagesGotoDetail | undefined;
  deliverLanguagesFocus(): void;
  enterOfferedWorkspace(id: BuilderWorkspace, options?: { fromMode?: boolean }): boolean;
  enterWorkspace(id: BuilderWorkspace, options?: { fromMode?: boolean }): void;
  syncLogic(): void;
  onOverview(): boolean;
  bringFormBack(toOverview: boolean): void;
  supersedeActivation(): void;
  endTrying(): void;
  putPhoneSheetsAway(): void;
  syncOverview(): void;
  syncData(): void;
  syncLanguages(): void;
  syncPrint(): void;
  renderAddRail(): void;
  applyWorkspace(): void;
  readonly activeController: BuilderController;
  hostPanels(): HTMLElement[];
  hostStripItems(): HTMLElement[];
  setPanel(requested: DatumBuilderPanel | undefined): void;
  syncPhone(): void;
  syncTopRow(): void;
  savePanels(): void;
}

/** A workspace's name on the bar, in the builder's words. */
export function workspaceLabel(shell: WorkspacesHost, id: BuilderWorkspace): string {
  return shell.words.text(`shell.workspace.${id}`);
}

/** The count drawn on each tab: the reported problems, and for Data the form's data-key clashes. */
export function applyWorkspaceCounts(shell: WorkspacesHost): void {
  if (!shell.wrapEl) {
    return;
  }
  for (const tab of shell.rootNode.querySelectorAll<HTMLElement>("[data-workspace-tab]")) {
    const id = tab.dataset.workspaceTab as BuilderWorkspace;
    const count = (shell.workspaceProblemsValue[id] ?? 0) + (id === "data" ? shell.ctrl.dataKeyProblems().length : 0);
    let badge = tab.querySelector<HTMLElement>(".workspace-count");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "workspace-count";
        badge.setAttribute("aria-hidden", "true");
        tab.append(badge);
      }
      badge.textContent = String(count);
      tab.setAttribute("aria-label", shell.words.text("phoneMenu.row", { label: shell.workspaceLabel(id), problems: shell.words.plural("problems.count", count) }));
    } else {
      badge?.remove();
      tab.removeAttribute("aria-label");
    }
  }
  shell.syncTopRow();
}

/**
 * Whether a mode belongs to a designer workspace the builder leaves out (`features`,
 * `hidden-workspaces`): such a mode stays registered but is never put on the page, nor offered.
 */
export function modeExcluded(shell: WorkspacesHost, modeId: string): boolean {
  const workspace = workspaceForMode(modeId);
  return workspace !== undefined && !shell.availableWorkspaces().includes(workspace);
}

/**
 * The form workspace to go back to when a designer's mode leaves the page: the last one the
 * author was on, unless the `features` list has since taken it away (then the Form workspace),
 * so an excluded workspace is never entered, and its chunk never fetched.
 */
export function formWorkspaceToReturn(shell: WorkspacesHost): BuilderWorkspace {
  const available = shell.availableWorkspaces();
  if (available.includes(shell.lastFormWorkspace)) {
    return shell.lastFormWorkspace;
  }
  return available.includes("form") ? "form" : (available.find((id) => !isDesignerWorkspace(id)) ?? "form");
}

/**
 * Leaves a workspace the host has just taken away (`features`, `hidden-workspaces`). The host
 * decided, so the author is not asked: what the removed workspace holds unapplied is discarded
 * through that surface's own discard (which clears its pending state and its guard), and the
 * move is made at once. A Stay would leave the author inside a workspace the bar no longer
 * offers. Nothing else is discarded: a draft in the inspector or a scenario in the Tests panel,
 * which stay open beside the workspace the author lands on, are not the removed workspace's.
 */
export function leaveRemovedWorkspace(shell: WorkspacesHost, target: BuilderWorkspace): void {
  shell.languagesFocus = undefined;
  if (shell.workspaceValue === "languages") {
    shell.languagesEl?.discardPending();
  } else if (shell.workspaceValue === "logic") {
    shell.logicEl?.discardPending();
  }
  shell.enterWorkspace(target);
}

export function switchWorkspace(shell: WorkspacesHost, id: BuilderWorkspace): boolean {
  if (!isWorkspace(id) || !shell.availableWorkspaces().includes(id)) {
    return false;
  }
  if (id === shell.workspaceValue) {
    return true;
  }
  return shell.activeController.requestLeave(() => {
    if (!shell.enterOfferedWorkspace(id)) {
      if (id === "languages") {
        shell.languagesFocus = undefined;
      }
      return;
    }
    // The leave guard may have held the switch behind its prompt: the run that follows the
    // answer is what puts Languages on the page, so it is also what tells the surface (the
    // surface's chunk, when it is not loaded yet, hears it when it arrives: see syncLanguages).
    if (id === "languages") {
      shell.deliverLanguagesFocus();
    }
  });
}

/**
 * Languages, past the guard, filtered to one component or one header or footer part:
 * where a panel's "Open in Languages" line leads. The surface hears
 * `builder-languages-goto` on itself and filters its texts to it. The focus is kept while the
 * leave guard holds the switch behind its prompt, and while the surface's chunk is not on the
 * page yet (see {@link syncLanguages}); it is dropped only when there is no Languages
 * workspace to go to.
 */
export function openLanguagesFor(shell: WorkspacesHost, focus: BuilderLanguagesGotoDetail): void {
  if (!shell.availableWorkspaces().includes("languages")) {
    shell.languagesFocus = undefined;
    return;
  }
  shell.languagesFocus = focus;
  switchWorkspace(shell, "languages");
  // Already on the page (or the switch is a no-op): the surface is told now.
  shell.deliverLanguagesFocus();
}

export function deliverLanguagesFocus(shell: WorkspacesHost): void {
  const detail = shell.languagesFocus;
  if (detail === undefined || shell.languagesEl === undefined || shell.workspaceValue !== "languages") {
    return;
  }
  shell.languagesFocus = undefined;
  shell.languagesEl.dispatchEvent(new CustomEvent<BuilderLanguagesGotoDetail>("builder-languages-goto", { detail }));
}

/** Form, past the guard, then `then` there: where Languages sends the author to change a thing. */
export function leaveLanguagesFor(shell: WorkspacesHost, then: () => void): void {
  if (!shell.availableWorkspaces().includes("form")) {
    return;
  }
  shell.activeController.requestLeave(() => {
    if (shell.enterOfferedWorkspace("form")) {
      then();
    }
  });
}

/**
 * A switch the leave guard ran, perhaps after holding it behind its prompt: the host may have
 * taken the workspace away while the prompt was up (`features`, `hidden-workspaces`, a mode
 * removed), and an excluded workspace is never entered. Returns whether it is now on the page.
 */
export function enterOfferedWorkspace(shell: WorkspacesHost, id: BuilderWorkspace, options: { fromMode?: boolean } = {}): boolean {
  if (!shell.availableWorkspaces().includes(id)) {
    return false;
  }
  shell.enterWorkspace(id, options);
  return true;
}

/**
 * The switch itself, past the guard. From a mode change (`fromMode`) the mode is already right;
 * otherwise the form comes back on the page: a form workspace edits it, and Journeys and PDF
 * open on their overview, the form the page's mode until a card opens a designer.
 */
export function enterWorkspace(shell: WorkspacesHost, id: BuilderWorkspace, options: { fromMode?: boolean } = {}): void {
  const previous = shell.workspaceValue;
  if (id === previous) {
    return;
  }
  // Try it belongs to the canvas it was started on: it never carries into another workspace.
  shell.endTrying();
  // Read before the switch: applyWorkspace below takes the overview down.
  const fromOverview = isDesignerWorkspace(previous) && shell.overviewShown;
  shell.workspacePanels.set(previous, shell.activePanel);
  shell.workspaceValue = id;
  if (!isDesignerWorkspace(id)) {
    shell.lastFormWorkspace = id;
  }
  if (!options.fromMode) {
    // The author's choice wins over a designer still activating (an overview card's Open whose chunk is coming).
    shell.supersedeActivation();
  }
  if (!options.fromMode && shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    // From a designer: the form back; into a designer's workspace (the other one's tab), on its overview.
    shell.bringFormBack(isDesignerWorkspace(id));
  }
  if (shell.phone) {
    // A phone opens every workspace with no sheet up: the Form's inspector, Try it and its results stay behind.
    shell.putPhoneSheetsAway();
  }
  shell.applyWorkspace();
  // The open panel stays when the new workspace offers it too (the palette from Form into a PDF
  // layout); otherwise the workspace's own: the one last open there, else its default.
  const open = shell.activePanel;
  const shellPanel = SHELL_PANELS.find((entry) => entry.id === open);
  const offered = open !== undefined && (shellPanel ? shellPanel.workspaces.includes(id) : shell.hostPanels().some((hosted) => hosted.dataset.panel === open));
  // From an overview, whatever is opened opens bare: no panel is chosen for the author.
  if ((isDesignerWorkspace(id) && shell.activeMode.id === PRIMARY_BUILDER_MODE) || fromOverview || shell.phone) {
    // An overview has no drawer of its own; a phone opens every workspace on a clear canvas.
    shell.setPanel(undefined);
  } else if (!offered) {
    shell.setPanel(shell.workspacePanels.has(id) ? shell.workspacePanels.get(id) : WORKSPACE_DEFAULT_PANEL[id]);
  }
  if (shell.propertiesEl) {
    shell.propertiesEl.inspectorTab = id === "logic" ? "rules" : "properties";
  }
  reflectWorkspace(shell);
  shell.savePanels();
  shell.dispatchEvent(
    new CustomEvent<BuilderWorkspaceChangeDetail>("builder-workspace-change", { detail: { workspace: id, previous }, bubbles: true, composed: true })
  );
}

export function applyWorkspace(shell: WorkspacesHost): void {
  if (!shell.wrapEl) {
    return;
  }
  const id = shell.workspaceValue;
  shell.wrapEl.dataset.workspace = id;
  const available = shell.availableWorkspaces();
  for (const tab of shell.rootNode.querySelectorAll<HTMLElement>("[data-workspace-tab]")) {
    const tabId = tab.dataset.workspaceTab as BuilderWorkspace;
    // A workspace the host has taken away is never drawn as the one the author is in.
    const current = tabId === id && available.includes(tabId);
    tab.hidden = !available.includes(tabId);
    tab.setAttribute("aria-selected", String(current));
    tab.tabIndex = current ? 0 : -1;
  }
  const menu = shell.rootNode.querySelector<HTMLSelectElement>("[data-workspace-menu]");
  if (menu) {
    for (const option of menu.options) {
      option.hidden = !available.includes(option.value as BuilderWorkspace);
      option.disabled = option.hidden;
    }
    menu.value = id;
  }
  // One workspace, or none to choose between: no switch at all.
  const nav = shell.rootNode.querySelector<HTMLElement>("[data-workspaces-nav]");
  if (nav) {
    nav.hidden = available.length < 2;
  }
  shell.renderAddRail();
  shell.syncLogic();
  shell.syncData();
  shell.syncLanguages();
  shell.syncPrint();
  shell.syncOverview();
  if (shell.propertiesEl) {
    // The surfaces in the canvas's place draw the inspector's prompt themselves.
    shell.propertiesEl.promptsElsewhere = id === "logic" || id === "data" || id === "languages" || id === "print" || shell.onOverview();
  }
  for (const panel of [shell.propertiesEl, shell.formSettingsEl, shell.chromePanelEl]) {
    if (panel) {
      panel.languagesWorkspace = available.includes("languages");
    }
  }
  for (const item of [...shell.rootNode.querySelectorAll<HTMLElement>("[data-strip] [data-panel]"), ...shell.hostStripItems()]) {
    const owners = (item.dataset.workspaces ?? item.dataset.workspace ?? "").split(/\s+/).filter(Boolean);
    item.toggleAttribute("data-out-of-workspace", owners.length > 0 && !owners.includes(id));
  }
  shell.applyWorkspaceCounts();
  shell.syncPhone();
}

export function reflectWorkspace(shell: WorkspacesHost): void {
  if (shell.getAttribute("workspace") !== shell.workspaceValue) {
    shell.setAttribute("workspace", shell.workspaceValue);
  }
  // The Variables panel lists what the workspace is about.
  if (shell.variablesPanelEl) {
    shell.variablesPanelEl.workspace = shell.workspaceValue;
    // Print's slots read placeholders, the form's other workspaces rules.
    shell.variablesPanelEl.syntax = shell.workspaceValue === "print" ? "placeholders" : undefined;
  }
}
