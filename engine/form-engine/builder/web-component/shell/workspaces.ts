/**
 * Switching workspaces: which ones the bar offers, entering one (held by the unsaved-edits
 * prompt when the author asks, at once when a mode or the host does), the counts on the tabs,
 * the Languages workspace's hand-off and how the wrap and the attribute follow the workspace on
 * the page. Functions over the builder element, which keeps the workspace state.
 */
import { PRIMARY_BUILDER_MODE } from "./builder-modes.js";
import type { BuilderLanguagesGotoDetail } from "../../languages/languages-surface.js";
import {
  type BuilderWorkspace,
  isDesignerWorkspace,
  workspaceForMode,
  type BuilderWorkspaceChangeDetail,
  isWorkspace
} from "./workspace-ids.js";
import { SHELL_PANELS, WORKSPACE_DEFAULT_PANEL } from "./strip-panels.js";
import type { DatumBuilderPanel } from "./element-types.js";
import type { ShellInternals } from "./shell-internals.js";
import { syncTopRow, putPhoneSheetsAway, syncPhone } from "./phone-tier.js";
import { endTrying } from "./try-it-wiring.js";
import { supersedeActivation } from "./modes-and-documents.js";
import {
  bringFormBack,
  syncLogic,
  syncData,
  syncLanguages,
  syncPrint,
  syncOverview,
  syncCovered,
  onOverview
} from "./workspace-surfaces.js";
import { drawnParts, hostPanels, renderAddRail, hostStripItems } from "./shell-dom.js";
import { setPanel, savePanels } from "./strip-panel-state.js";
import { hold, offered, whileHeld } from "./held-facts.js";

/** A workspace's name on the bar, in the builder's words. */
export function workspaceLabel(shell: ShellInternals, id: BuilderWorkspace): string {
  return shell.words.text(`shell.workspace.${id}`);
}

/** The count drawn on each tab: the reported problems, and for Data the form's data-key clashes. */
export function applyWorkspaceCounts(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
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
      tab.setAttribute(
        "aria-label",
        shell.words.text("phoneMenu.row", {
          label: workspaceLabel(shell, id),
          problems: shell.words.plural("problems.count", count)
        })
      );
    } else {
      badge?.remove();
      tab.removeAttribute("aria-label");
    }
  }
  syncTopRow(shell);
}

/**
 * Whether a mode belongs to a designer workspace the builder leaves out (`features`,
 * `hidden-workspaces`): such a mode stays registered but is never put on the page, nor offered.
 */
export function modeExcluded(shell: ShellInternals, modeId: string): boolean {
  const workspace = workspaceForMode(modeId);
  return workspace !== undefined && !shell.availableWorkspaces().includes(workspace);
}

/**
 * The form workspace to go back to when a designer's mode leaves the page: the last one the
 * author was on, unless the `features` list has since taken it away (then the Form workspace),
 * so an excluded workspace is never entered, and its chunk never fetched.
 */
export function formWorkspaceToReturn(shell: ShellInternals): BuilderWorkspace {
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
export function leaveRemovedWorkspace(shell: ShellInternals, target: BuilderWorkspace): void {
  shell.languagesFocus = undefined;
  if (shell.workspaceValue === "languages") {
    shell.languagesEl?.discardPending();
  } else if (shell.workspaceValue === "logic") {
    shell.logicEl?.discardPending();
  }
  enterWorkspace(shell, target, { keepPanel: true });
}

export function switchWorkspace(
  shell: ShellInternals,
  id: BuilderWorkspace,
  options: { keepPanel?: boolean } = {}
): boolean {
  if (!isWorkspace(id) || !shell.availableWorkspaces().includes(id)) {
    return false;
  }
  if (id === shell.workspaceValue) {
    return true;
  }
  // The host may take the workspace away while the prompt holds the switch: it is then not entered.
  return shell.activeController.requestLeave(
    whileHeld(
      hold(offered(shell, id)),
      () => {
        enterWorkspace(shell, id, options);
        // The leave guard may have held the switch behind its prompt: the run that follows the
        // answer is what puts Languages on the page, so it is also what tells the surface (the
        // surface's chunk, when it is not loaded yet, hears it when it arrives: see syncLanguages).
        if (id === "languages") {
          deliverLanguagesFocus(shell);
        }
      },
      () => {
        if (id === "languages") {
          shell.languagesFocus = undefined;
        }
      }
    )
  );
}

/**
 * Languages, past the guard, filtered to one component or one header or footer part:
 * where a panel's "Open in Languages" line leads. The surface hears
 * `builder-languages-goto` on itself and filters its texts to it. The focus is kept while the
 * leave guard holds the switch behind its prompt, and while the surface's chunk is not on the
 * page yet (see {@link syncLanguages}); it is dropped only when there is no Languages
 * workspace to go to.
 */
export function openLanguagesFor(shell: ShellInternals, focus: BuilderLanguagesGotoDetail): void {
  if (!shell.availableWorkspaces().includes("languages")) {
    shell.languagesFocus = undefined;
    return;
  }
  shell.languagesFocus = focus;
  switchWorkspace(shell, "languages");
  // Already on the page (or the switch is a no-op): the surface is told now.
  deliverLanguagesFocus(shell);
}

export function deliverLanguagesFocus(shell: ShellInternals): void {
  const detail = shell.languagesFocus;
  if (detail === undefined || shell.languagesEl === undefined || shell.workspaceValue !== "languages") {
    return;
  }
  shell.languagesFocus = undefined;
  shell.languagesEl.dispatchEvent(new CustomEvent<BuilderLanguagesGotoDetail>("builder-languages-goto", { detail }));
}

/** Form, past the guard, then `then` there: where Languages sends the author to change a thing. */
export function leaveLanguagesFor(shell: ShellInternals, then: () => void): void {
  if (!shell.availableWorkspaces().includes("form")) {
    return;
  }
  shell.activeController.requestLeave(
    whileHeld(hold(offered(shell, "form")), () => {
      enterWorkspace(shell, "form");
      then();
    })
  );
}

/**
 * The switch itself, past the guard. From a mode change (`fromMode`) the mode is already right;
 * otherwise the form comes back on the page: a form workspace edits it, and Journeys and PDF
 * open on their overview, the form the page's mode until a card opens a designer. The open panel
 * stays behind, each workspace having its own, unless the move is made from the panel or by the
 * host (`keepPanel`) and the new workspace offers it.
 */
export function enterWorkspace(
  shell: ShellInternals,
  id: BuilderWorkspace,
  options: { fromMode?: boolean; keepPanel?: boolean; leftPanel?: DatumBuilderPanel | undefined } = {}
): void {
  const previous = shell.workspaceValue;
  if (id === previous) {
    return;
  }
  // Try it belongs to the canvas it was started on: it never carries into another workspace.
  endTrying(shell);
  // Read before the switch: applyWorkspace below takes the overview down.
  const fromOverview = isDesignerWorkspace(previous) && shell.overviewShown;
  shell.workspacePanels.set(previous, "leftPanel" in options ? options.leftPanel : shell.activePanel);
  shell.workspaceValue = id;
  if (!isDesignerWorkspace(id)) {
    shell.lastFormWorkspace = id;
  }
  if (!options.fromMode) {
    // The author's choice wins over a designer still activating (an overview card's Open whose chunk is coming).
    supersedeActivation(shell);
  }
  if (!options.fromMode && shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    // From a designer: the form back; into a designer's workspace (the other one's tab), on its overview.
    bringFormBack(shell, isDesignerWorkspace(id));
  }
  if (shell.phone) {
    // A phone opens every workspace with no sheet up: the Form's inspector, Try it and its results stay behind.
    putPhoneSheetsAway(shell);
  }
  // One paint for the whole move, the tab it opens on included.
  const inspector = drawnParts(shell).propertiesEl;
  inspector?.suspendPaints();
  try {
    showWorkspace(shell, id, fromOverview, options.keepPanel === true);
  } finally {
    inspector?.resumePaints();
  }
  if (shell.narrow && shell.wideState) {
    // What a widening builder puts back is this workspace's panel, not the one left behind.
    shell.wideState.panel = shell.activePanel;
  }
  reflectWorkspace(shell);
  savePanels(shell);
  shell.dispatchEvent(
    new CustomEvent<BuilderWorkspaceChangeDetail>("builder-workspace-change", {
      detail: { workspace: id, previous },
      bubbles: true,
      composed: true
    })
  );
}

/** Whether a panel can be open in a workspace: the strip offers it there, or the host has it slotted. */
function panelOffered(shell: ShellInternals, id: BuilderWorkspace, panel: DatumBuilderPanel): boolean {
  const shellPanel = SHELL_PANELS.find((entry) => entry.id === panel);
  return shellPanel
    ? shellPanel.workspaces.includes(id)
    : hostPanels(shell).some((hosted) => hosted.dataset.panel === panel);
}

/** The panel a workspace opens on: the one last open there (none included), else its default. */
function workspacePanel(shell: ShellInternals, id: BuilderWorkspace): DatumBuilderPanel | undefined {
  if (!shell.workspacePanels.has(id)) {
    return WORKSPACE_DEFAULT_PANEL[id];
  }
  const last = shell.workspacePanels.get(id);
  // A host may have taken its panel off the page since.
  return last === undefined || panelOffered(shell, id, last) ? last : WORKSPACE_DEFAULT_PANEL[id];
}

/** The workspace just entered put on the page: its surface or its canvas, its panel and the inspector's tab. */
function showWorkspace(shell: ShellInternals, id: BuilderWorkspace, fromOverview: boolean, keepPanel: boolean): void {
  shell.applyWorkspace();
  const open = shell.activePanel;
  // From an overview, whatever is opened opens bare: no panel is chosen for the author.
  if ((isDesignerWorkspace(id) && shell.activeMode.id === PRIMARY_BUILDER_MODE) || fromOverview || shell.phone) {
    // An overview has no drawer of its own; a phone opens every workspace on a clear canvas.
    setPanel(shell, undefined);
  } else if (!keepPanel || open === undefined || !panelOffered(shell, id, open)) {
    const own = workspacePanel(shell, id);
    if (own !== open) {
      setPanel(shell, own);
    }
  }
  if (drawnParts(shell).propertiesEl) {
    shell.propertiesEl.inspectorTab = id === "logic" ? "rules" : "properties";
  }
}

export function applyWorkspace(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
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
  renderAddRail(shell);
  syncLogic(shell);
  syncData(shell);
  syncLanguages(shell);
  syncPrint(shell);
  syncOverview(shell);
  if (drawnParts(shell).propertiesEl) {
    // The surfaces in the canvas's place draw the inspector's prompt themselves.
    shell.propertiesEl.promptsElsewhere =
      id === "logic" || id === "data" || id === "languages" || id === "print" || onOverview(shell);
  }
  for (const panel of [shell.propertiesEl, shell.formSettingsEl, shell.chromePanelEl]) {
    if (panel) {
      panel.languagesWorkspace = available.includes("languages");
    }
  }
  // Once the workspace is drawn: a panel it brings back is measured where it stands.
  syncCovered(shell);
  for (const item of [
    ...shell.rootNode.querySelectorAll<HTMLElement>("[data-strip] [data-panel]"),
    ...hostStripItems(shell)
  ]) {
    const owners = (item.dataset.workspaces ?? item.dataset.workspace ?? "").split(/\s+/).filter(Boolean);
    item.toggleAttribute("data-out-of-workspace", owners.length > 0 && !owners.includes(id));
  }
  applyWorkspaceCounts(shell);
  syncPhone(shell);
}

export function reflectWorkspace(shell: ShellInternals): void {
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
