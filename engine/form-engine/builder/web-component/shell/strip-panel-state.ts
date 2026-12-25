/**
 * The activity strip's panels at work: opening one, the panels whose body is a chunk of its own
 * (fetched, adopted, or failed with a note), the palette that opens on an empty form, the
 * inspector's drawer and what `persist-panels` remembers. Functions over the builder element,
 * which keeps the open panel and the loads in flight.
 */
import { escapeHtml } from "../../../render/core/escape-html.js";
import { PRIMARY_BUILDER_MODE } from "./builder-modes.js";
import type { DatumBuilderChromePanelElement } from "../../chrome/builder-chrome-panel.js";
import type { DatumBuilderVariablesPanelElement } from "../../variables/builder-variables-panel.js";
import type { DatumBuilderTestsPanelElement } from "../../form-tests/builder-tests-panel.js";
import { readPanelMemory, writePanelMemory, type PanelMemory } from "./panel-memory.js";
import { featureOn } from "./builder-features.js";
import type { DatumBuilderPanel } from "./element-types.js";
import { DESIGNER_WORKSPACES } from "./workspace-ids.js";
import {
  type ShellPanel,
  SHELL_PANELS,
  REMEMBERED_PANELS,
  type LazyPanelId,
  panelLoader,
  isLazyPanel
} from "./strip-panels.js";
import type { ShellInternals } from "./shell-internals.js";
import { usablePanel, panelOff } from "./features.js";
import { showScenarioOnCanvas, syncTestsPanelFeatures } from "./tests-wiring.js";
import { drawnParts, hostPanels, hostStripItems } from "./shell-dom.js";
import { syncPhone } from "./phone-tier.js";
import { failedCard } from "./workspace-surfaces.js";
import { reportLoadFailure } from "../shared/load-failure.js";
import { feedVariablesFunctions } from "./words-and-glyphs.js";
import { hold } from "./held-facts.js";
import { focusRests } from "../shared/resting-focus.js";

/** Each of SHELL_PANELS with the element it shows. */
export function shellPanelElements(shell: ShellInternals): Array<[ShellPanel["id"], HTMLElement | undefined]> {
  const elements: Record<ShellPanel["id"], HTMLElement | undefined> = {
    form: shell.formSettingsEl,
    // The lazy panels' elements in the markup, loaded or not: hiding one is an attribute.
    chrome: shell.chromePanelHost,
    components: shell.toolbarEl,
    outline: shell.outlineEl,
    fields: shell.fieldsEl,
    variables: shell.variablesPanelHost,
    tests: shell.testsPanelHost,
    view: shell.viewPanelEl,
    settings: shell.settingsPanelEl
  };
  return SHELL_PANELS.map((panel) => [panel.id, elements[panel.id]]);
}

/** Whether the open side panel has a dialog up. A person can still change the builder's width under it, which must not put the panel away. */
export function panelDialogUp(shell: ShellInternals): boolean {
  const open = shellPanelElements(shell).find(([id]) => id === shell.activePanel)?.[1];
  return Boolean(open?.shadowRoot?.querySelector("dialog[open]"));
}

/** The same of the inspector: folded, it would draw no dialog, and drop what is typed in one as the selection moves on. */
export function inspectorDialogUp(shell: ShellInternals): boolean {
  return Boolean(shell.propertiesEl.shadowRoot?.querySelector("dialog[open]"));
}

/**
 * Whether a side panel has to wait: where it opens in the inspector's place (one drawer beside the
 * canvas, one sheet on a phone), a dialog the inspector has up would go out of sight with it and
 * still hold the page. A person cannot open one past the dialog, so this is asked for code.
 */
export function inspectorHoldsPlace(shell: ShellInternals): boolean {
  return (shell.narrow || shell.medium) && inspectorDialogUp(shell);
}

/**
 * The author's own move between side panels (a strip item, Add): a panel
 * that edits the root's draft — Form, Header & footer — asks about its unapplied edits before
 * it goes, as the inspector does when its selection changes.
 */
export function switchPanel(shell: ShellInternals, panel: DatumBuilderPanel | undefined): void {
  // The author's own move: the palette's state is theirs from here.
  shell.autoPalette = false;
  const holdsRoot = shell.activePanel === "form" || shell.activePanel === "chrome";
  if (holdsRoot && panel !== shell.activePanel) {
    // The Form panel edits the root of the tree on the page (a PDF layout's too); Header & footer the form's.
    const controller = shell.activePanel === "chrome" ? shell.ctrl : shell.activeMode.controller;
    controller.requestPanelLeave(() => setPanel(shell, panel));
    return;
  }
  setPanel(shell, panel);
}

export function setPanel(shell: ShellInternals, requested: DatumBuilderPanel | undefined): void {
  // A panel the `features` list or `hidden-panels` leaves off is never the open one, nor loaded:
  // the workspace's own opens in its place, a remembered one at connect included.
  const panel = usablePanel(shell, requested);
  const leftTests = shell.activePanel === "tests" && panel !== "tests";
  shell.activePanel = panel;
  // The panel that handed the canvas a scenario step closing ends the showing. Try it taking
  // the side column away to make room for its panel is not the author closing it: the showing is why Try it is on.
  if (leftTests && !shell.enteringTry) {
    showScenarioOnCanvas(shell, undefined);
  }
  // Another panel open is somebody's choice, not the shell's palette.
  if (panel !== undefined && panel !== "components") {
    shell.autoPalette = false;
  }
  if (!drawnParts(shell).wrapEl) {
    return;
  }
  shell.wrapEl.toggleAttribute("data-side-collapsed", panel === undefined);
  shell.wrapEl.toggleAttribute("data-drawer-open", panel !== undefined);
  // The open panel's id, for the drawer widths a panel sets for itself (PANEL_DRAWER_WIDTHS).
  if (panel === undefined) {
    delete shell.wrapEl.dataset.openPanel;
  } else {
    shell.wrapEl.dataset.openPanel = panel;
  }
  for (const [id, element] of shellPanelElements(shell)) {
    if (element) {
      element.hidden = panel !== id;
    }
  }
  let hostFloating = false;
  for (const hosted of hostPanels(shell)) {
    hosted.hidden = hosted.dataset.panel !== panel;
    hostFloating ||= !hosted.hidden && hosted.hasAttribute("data-floating");
  }
  // A host's panel that draws its own cards says so (data-floating); slotted, the drawer's :has() cannot see it.
  shell.rootNode.querySelector("[data-side]")?.toggleAttribute("data-host-floating", hostFloating);
  // A lazy panel's body is fetched the first time it opens: a remembered one at connect.
  if (isLazyPanel(panel)) {
    void ensureLazyPanel(shell, panel);
  }
  // A host's items are marked as the shell's are, so one item shows selected whichever opened it.
  for (const button of [
    ...shell.rootNode.querySelectorAll<HTMLElement>("[data-strip] [role=tab]"),
    ...hostStripItems(shell)
  ]) {
    const selected = button.dataset.panel === panel;
    button.setAttribute("aria-selected", String(selected));
  }
  // Add opens the palette: it shows pressed while the palette is open.
  shell.rootNode.querySelector("[data-rail-more]")?.setAttribute("aria-pressed", String(panel === "components"));
  // Narrow: a panel opening as a drawer folds the inspector, so one drawer is up at a time.
  if (shell.narrow && panel !== undefined && !shell.propertiesEl.collapsed) {
    foldInspector(shell, true);
  } else if (
    shell.medium &&
    panel !== undefined &&
    !shell.propertiesEl.collapsed &&
    !shell.wrapEl.hasAttribute("data-no-selection")
  ) {
    // Medium: one drawer beside the canvas. The palette opening puts the inspector away for the session.
    shell.yieldedProps = true;
    foldInspector(shell, true);
  } else if (shell.medium && panel === undefined && shell.yieldedProps) {
    // The drawer that sent the inspector away has gone: the inspector comes back.
    shell.yieldedProps = false;
    foldInspector(shell, false);
  }
  syncPhone(shell);
  savePanels(shell);
  syncLazyPanelNotes(shell);
  // The shell settling its own palette as it mounts is no move for a host to hear of.
  if (shell.quietPanel) {
    return;
  }
  shell.dispatchEvent(
    new CustomEvent<{ panel: DatumBuilderPanel | undefined }>("builder-panel-change", {
      detail: { panel },
      bubbles: true,
      composed: true
    })
  );
}

/**
 * Whether the form has nothing to add to yet: no component, or only the Submit
 * button File > New seeds (an untouched one, id and words as seeded). A form with anything
 * else is one the author is working on, and the palette has no business over its canvas.
 */
export function formHasNoComponents(shell: ShellInternals): boolean {
  const components = Object.values(shell.ctrl.snapshot().children ?? {}).flatMap((group) => group ?? []);
  if (components.length === 0) {
    return true;
  }
  const [only] = components;
  const configuration = (only?.configuration ?? {}) as { label?: unknown; action?: unknown };
  return (
    components.length === 1 &&
    only?.id === "submit" &&
    only.type === "button" &&
    configuration.label === "Submit" &&
    configuration.action === "submit"
  );
}

/**
 * Puts the Components palette as the shell's own rule has it: open for a form with no
 * components, shut for one with some, and never the other way over a choice the author made.
 * Run as the shell comes up and whenever a form is put in place (File > Open and New, a host's
 * definition). A phone or narrow shell keeps its drawers put away. Not written to `persist-panels`.
 */
export function settlePalette(shell: ShellInternals, quiet = false): void {
  if (
    !shell.autoPalette ||
    !drawnParts(shell).wrapEl ||
    shell.workspaceValue !== "form" ||
    shell.activeMode.id !== PRIMARY_BUILDER_MODE
  ) {
    return;
  }
  const open = shell.activePanel;
  if (open !== undefined && open !== "components") {
    return;
  }
  const wanted = formHasNoComponents(shell) ? "components" : undefined;
  if (wanted === open || (wanted !== undefined && (shell.narrow || shell.phone))) {
    return;
  }
  shell.passing = true;
  shell.quietPanel = quiet;
  try {
    setPanel(shell, wanted);
  } finally {
    shell.passing = false;
    shell.quietPanel = false;
  }
}

/** A click on the canvas puts away a palette the shell opened itself; one the author opened stays. */
export function dismissAutoPalette(shell: ShellInternals): void {
  if (!shell.autoPalette || shell.activePanel !== "components") {
    return;
  }
  shell.passing = true;
  try {
    setPanel(shell, undefined);
  } finally {
    shell.passing = false;
  }
}

export function lazyPanelHost(shell: ShellInternals, id: LazyPanelId): HTMLElement | undefined {
  if (id === "chrome") {
    return shell.chromePanelHost;
  }
  return id === "variables" ? shell.variablesPanelHost : shell.testsPanelHost;
}

/** The upgraded element of a lazy panel, once its chunk is wired. */
export function lazyPanelElement(shell: ShellInternals, id: LazyPanelId): HTMLElement | undefined {
  if (id === "chrome") {
    return shell.chromePanelEl;
  }
  return id === "variables" ? shell.variablesPanelEl : shell.testsPanelEl;
}

/**
 * Makes a lazy strip panel's body ready: at once when its chunk is already on the
 * page, else fetched, its element showing the loading card meanwhile and the failure card
 * with Retry when the fetch fails. Resolves once the panel is wired (or the load failed, or
 * the markup was redrawn while it was in flight: the new markup asks for itself). One load
 * per panel at a time; the loaders fetch each chunk once per page.
 */
export function ensureLazyPanel(shell: ShellInternals, id: LazyPanelId): Promise<void> {
  const host = lazyPanelHost(shell, id);
  const loader = panelLoader(id);
  if (!host || !loader || lazyPanelElement(shell, id)) {
    return Promise.resolve();
  }
  // Focus on the failure card's Retry (or the loading card) is destroyed when the card is replaced: remember it, and put it back.
  const hadFocus = focusIsIn(shell, host);
  if (loader.loaded()) {
    adoptLazyPanelSafely(shell, id, host, hadFocus);
    return Promise.resolve();
  }
  const inFlight = shell.lazyPanelLoads.get(id);
  if (inFlight && inFlight.host === host) {
    return inFlight.promise;
  }
  // No aria-busy: a busy live region is not announced, and nothing would clear it (the card is replaced).
  host.innerHTML = `<div class="logic-state" role="status" tabindex="-1"><p>${escapeHtml(shell.words.text(`shell.load.${id}`))}</p></div>`;
  if (hadFocus) {
    host.querySelector<HTMLElement>("[role=status]")?.focus();
  }
  // Markup redrawn while the chunk came asks for itself: the panel lands only in the host it was asked for.
  const ticket = hold(() => lazyPanelHost(shell, id));
  const promise = loader.load().then(
    () => {
      if (shell.lazyPanelLoads.get(id)?.promise === promise) {
        shell.lazyPanelLoads.delete(id);
      }
      if (ticket()) {
        adoptLazyPanelSafely(shell, id, host, hadFocus || focusIsIn(shell, host));
      }
    },
    (cause: unknown) => {
      if (shell.lazyPanelLoads.get(id)?.promise === promise) {
        shell.lazyPanelLoads.delete(id);
      }
      lazyPanelFailed(shell, id, host, cause, hadFocus || focusIsIn(shell, host));
    }
  );
  shell.lazyPanelLoads.set(id, { host, promise });
  return promise;
}

export function focusIsIn(shell: ShellInternals, host: HTMLElement): boolean {
  const active = shell.rootNode.activeElement;
  return active !== null && host.contains(active);
}

/**
 * Adopts a loaded panel; a throw (a panel setter, its resume paint) is the failure card and a
 * datum-error, never an unhandled rejection. The focus the card held moves into the panel.
 */
export function adoptLazyPanelSafely(
  shell: ShellInternals,
  id: LazyPanelId,
  host: HTMLElement,
  hadFocus: boolean
): void {
  try {
    adoptLazyPanel(shell, id);
  } catch (cause) {
    lazyPanelFailed(shell, id, host, cause, hadFocus);
    return;
  }
  // The card that held focus is gone: focus the panel's heading, so the keyboard stays in the drawer (Escape still reaches the shell).
  if (
    hadFocus &&
    lazyPanelHost(shell, id) === host &&
    (shell.rootNode.activeElement === null || focusRests(shell.wrapEl))
  ) {
    const heading = host.shadowRoot?.querySelector<HTMLElement>(".chrome-head, .variables-head, .tests-head");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
}

export function lazyPanelFailed(
  shell: ShellInternals,
  id: LazyPanelId,
  host: HTMLElement,
  cause: unknown,
  hadFocus: boolean
): void {
  const adopted = lazyPanelElement(shell, id);
  if (lazyPanelHost(shell, id) === host && !adopted) {
    // Adopting hides the host while it upgrades: put its visibility back for the card.
    host.hidden = shell.activePanel !== id;
    host.innerHTML = failedCard(shell, `shell.load.failed.${id}`, `data-panel-retry="${id}"`);
    if (hadFocus) {
      host.querySelector<HTMLElement>("[data-panel-retry]")?.focus();
    }
  } else if (lazyPanelHost(shell, id) === host && adopted) {
    // The panel was upgraded and wired before a setter threw: it keeps what it drew, and its
    // shadow root cannot take a light-DOM card, so the failure sits beside it.
    showWiredPanelFailure(shell, id, host, cause);
  }
  // The host hears it too (absent-code resilience); Retry, or opening the panel again, fetches anew.
  reportLoadFailure(
    shell,
    `${shell.words.text(`shell.load.failed.${id}`)} ${shell.words.text("shell.load.check")}`,
    cause
  );
}

/** The alert beside a panel that wired but threw: shown while that panel is the open one, gone with the markup. */
export function showWiredPanelFailure(shell: ShellInternals, id: LazyPanelId, host: HTMLElement, cause: unknown): void {
  shell.lazyPanelNotes.get(id)?.remove();
  const reason = cause instanceof Error ? cause.message : String(cause);
  host.insertAdjacentHTML(
    "beforebegin",
    `<div class="logic-state" role="alert" data-panel-failed="${id}"${shell.activePanel === id ? "" : " hidden"}><p><strong>${escapeHtml(shell.words.text(`shell.load.failed.${id}`))}</strong></p><p>${escapeHtml(reason)}</p></div>`
  );
  shell.lazyPanelNotes.set(id, host.previousElementSibling as HTMLElement);
}

/** Keeps a wired panel's failure note in step with which panel is open. */
export function syncLazyPanelNotes(shell: ShellInternals): void {
  for (const [id, note] of shell.lazyPanelNotes) {
    note.hidden = shell.activePanel !== id;
  }
}

/**
 * Upgrades a lazy panel's element in the side column and feeds it everything the shell would
 * have set on it, in one paint: hidden while it upgrades, so its connect paints
 * nothing, then the properties under suspendPaints, its own hidden state put back last.
 */
export function adoptLazyPanel(shell: ShellInternals, id: LazyPanelId): void {
  const host = lazyPanelHost(shell, id);
  const module = panelLoader(id)?.loaded();
  if (!host || !module || lazyPanelElement(shell, id)) {
    return;
  }
  const shown = !host.hidden;
  host.hidden = true;
  // The loading or failure card was light DOM; the panel draws in its own shadow root.
  host.replaceChildren();
  module.define();
  if (typeof customElements !== "undefined") {
    customElements.upgrade(host);
  }
  if (typeof (host as Partial<DatumBuilderChromePanelElement>).suspendPaints !== "function") {
    // No custom elements here (a server render): the element stays bare.
    host.hidden = !shown;
    return;
  }
  const primary = shell.activeMode.id === PRIMARY_BUILDER_MODE;
  if (id === "chrome") {
    const panel = host as DatumBuilderChromePanelElement;
    panel.suspendPaints();
    try {
      panel.textLocale = shell.textLocaleValue;
      panel.textCatalog = shell.textCatalogValue;
      panel.icons = shell.optionsState.icons;
      panel.primary = primary;
      panel.jsonEnabled = featureOn(shell.featuresValue, "json");
      panel.translationsEnabled = featureOn(shell.featuresValue, "translations");
      panel.languagesWorkspace = shell.availableWorkspaces().includes("languages");
      panel.controller = shell.activeMode.controller;
    } finally {
      // Its own hidden state goes back even when a setter threw, so the resume paint can draw.
      host.hidden = !shown;
      shell.chromePanelEl = panel;
      panel.resumePaints();
    }
  } else if (id === "variables") {
    const panel = host as DatumBuilderVariablesPanelElement;
    panel.suspendPaints();
    try {
      panel.workspace = shell.workspaceValue;
      panel.syntax = shell.workspaceValue === "print" ? "placeholders" : undefined;
      // The references are the form's fields on every tab, so the panel reads the form's controller throughout.
      panel.controller = shell.ctrl;
      feedVariablesFunctions(shell, panel);
      panel.icons = shell.optionsState.icons;
      panel.primary = primary;
      panel.modeSyntax = shell.activeMode.variables;
      panel.journeyController =
        shell.activeMode.id === DESIGNER_WORKSPACES.journeys ? shell.activeMode.controller : undefined;
    } finally {
      host.hidden = !shown;
      shell.variablesPanelEl = panel;
      panel.resumePaints();
    }
  } else {
    const panel = host as DatumBuilderTestsPanelElement;
    panel.suspendPaints();
    try {
      panel.textLocale = shell.textLocaleValue;
      panel.textCatalog = shell.textCatalogValue;
      panel.icons = shell.optionsState.icons;
      panel.primary = primary;
      // Tests are the form's on every tab: the panel reads the form's controller throughout, as Variables does.
      panel.controller = shell.ctrl;
      // The whole definition (journeys, layouts, localization) for the runtime a scenario runs on; the panel swaps in the committed tree.
      panel.definition = () => shell.logicDefinitionSource?.();
      panel.formulaFunctions = shell.formulaFunctionsValue;
      panel.dataSources = () => shell.ctrl.dataSources();
      // Put back open by persist-panels: its first opening does not run the suite (set before it is shown).
      (panel as unknown as { restored?: boolean }).restored = shell.testsRestored;
      shell.testsRestored = false;
      syncTestsPanelFeatures(shell, panel);
    } finally {
      host.hidden = !shown;
      shell.testsPanelEl = panel;
      panel.resumePaints();
    }
  }
}

/**
 * The inspector column follows the selection: it is there when a component is
 * selected and gone — no stub, no grip, the canvas taking the width — when none is. Its own
 * `collapsed` state is left alone, so an author who folded it gets it back folded.
 *
 * The root is not an inspector subject. Selecting it (the outline's first row, the canvas's
 * root) opens the Form panel instead, so form-level settings are edited in one place.
 */
export function syncInspector(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
    return;
  }
  const controller = shell.activeMode.controller;
  const selected = controller.selectedComponentId();
  const isRoot = selected !== undefined && selected === controller.rootId();
  shell.wrapEl.toggleAttribute("data-no-selection", selected === undefined || isRoot);
  // In Logic the inspector opens on the selection's rules.
  if (shell.workspaceValue === "logic" && selected !== undefined && !isRoot) {
    shell.propertiesEl.inspectorTab = "rules";
  }
  // A phone: picking a component in the Components or Outline sheet puts the sheet away.
  if (
    shell.phone &&
    selected !== shell.selectionSeen &&
    (shell.activePanel === "components" || shell.activePanel === "outline")
  ) {
    setPanel(shell, undefined);
  }
  // Medium: a selection that brings the inspector up sends the palette drawer away, for the session only.
  if (
    shell.medium &&
    selected !== undefined &&
    !isRoot &&
    selected !== shell.selectionSeen &&
    shell.activePanel !== undefined &&
    !shell.propertiesEl.collapsed &&
    !["logic", "data", "languages", "print"].includes(shell.workspaceValue)
  ) {
    shell.passing = true;
    try {
      setPanel(shell, undefined);
    } finally {
      shell.passing = false;
    }
  }
  shell.selectionSeen = selected;
  if (isRoot && shell.activePanel !== "form" && !panelOff(shell, "form")) {
    setPanel(shell, "form");
  }
  syncPhone(shell);
}

/** Opens the inspector; Narrow shows one drawer at a time, so the side drawer goes. */
export function openInspector(shell: ShellInternals): void {
  shell.yieldedProps = false;
  foldInspector(shell, false);
  if ((shell.narrow || shell.medium) && shell.activePanel !== undefined) {
    setPanel(shell, undefined);
  }
}

/** Folds or opens the inspector from the shell's side (its stub's button goes through panel-toggle). */
export function foldInspector(shell: ShellInternals, collapsed: boolean): void {
  if (shell.propertiesEl.collapsed !== collapsed) {
    shell.propertiesEl.collapsed = collapsed;
  }
  shell.wrapEl.toggleAttribute("data-props-collapsed", collapsed);
  syncPhone(shell);
}

/**
 * Puts back the layout remembered under the key, if any: widths first, then the panel and the
 * inspector's fold. Before the shell is up (`live` false: its connect, which draws and reflects the
 * workspace next) the remembered workspace is written as the one to open on. Once it is up (a key
 * given after connect) the workspace is entered as `setWorkspace` enters one: past the
 * unsaved-edits guard, drawn and reflected, so the property, the attribute and the page agree.
 */
export function restorePanels(shell: ShellInternals, live = false): void {
  if (!shell.persistKey || !drawnParts(shell).wrapEl) {
    return;
  }
  const memory = readPanelMemory(shell.persistKey);
  if (!memory) {
    return;
  }
  // A layout the author left behind is their choice, the palette's state in it included, except that a
  // record naming no panel is what the shell writes while its own palette rule stands and a drawer
  // width or the folded inspector is stored (savePanels): the palette stays the shell's to settle.
  shell.autoPalette = memory.panel === null;
  shell.restoring = true;
  try {
    if (memory.sideWidth !== undefined) {
      shell.wrapEl.style.setProperty("--db-side-w", `${memory.sideWidth}px`);
    }
    if (memory.propsWidth !== undefined) {
      shell.wrapEl.style.setProperty("--db-props-w", `${memory.propsWidth}px`);
    }
    const panel = memory.panel ?? undefined;
    // A Tests panel put back open skips its opening run: a page load never runs a suite by itself.
    // Consumed when the panel is wired; dropped below when the panel is not the one that ends up open.
    shell.testsRestored = panel === "tests";
    // A chunk already on the page wired the panel while the markup was drawn, before this ran: tell that one now, still hidden.
    if (shell.testsRestored && shell.testsPanelEl) {
      (shell.testsPanelEl as unknown as { restored?: boolean }).restored = true;
      shell.testsRestored = false;
    }
    if (memory.workspace && shell.availableWorkspaces().includes(memory.workspace)) {
      if (live) {
        // Before the panel below: the remembered panel wins over the one the workspace opens on.
        shell.setWorkspace(memory.workspace);
      } else {
        shell.workspaceValue = memory.workspace;
        shell.lastFormWorkspace = memory.workspace;
        shell.workspaceRestored = true;
      }
    }
    if (shell.narrow) {
      // Applied when the shell widens; the drawers stay put away for now.
      shell.wideState = { panel, propsCollapsed: memory.propsCollapsed };
    } else {
      setPanel(shell, panel);
      foldInspector(shell, memory.propsCollapsed);
      if (shell.activePanel !== "tests") {
        shell.testsRestored = false;
      }
    }
  } finally {
    shell.restoring = false;
  }
}

/** Writes the panels as they stand under the key; a narrow shell writes nothing, its drawers being a passing state. */
export function savePanels(shell: ShellInternals): void {
  if (
    !shell.persistKey ||
    !drawnParts(shell).wrapEl ||
    !shell.panelsReady ||
    shell.narrow ||
    shell.restoring ||
    shell.passing ||
    (shell.medium && shell.yieldedProps)
  ) {
    return;
  }
  const width = (name: string): number | undefined => {
    const value = parseInt(shell.wrapEl.style.getPropertyValue(name), 10);
    return Number.isFinite(value) ? value : undefined;
  };
  /*
   * Only the shell's own panels are remembered, not a host's own panel, which may not be
   * slotted next time.
   */
  const open = shell.activePanel;
  // The palette the shell opened or shut by its own rule is not the author's choice:
  // nothing is written for it, so the next visit decides again by the form it finds.
  const remembered = shell.autoPalette ? null : (REMEMBERED_PANELS.find((candidate) => candidate === open) ?? null);
  const memory: PanelMemory = {
    panel: remembered,
    propsCollapsed: shell.propertiesEl.collapsed,
    workspace: shell.lastFormWorkspace
  };
  const sideWidth = width("--db-side-w");
  if (sideWidth !== undefined) {
    memory.sideWidth = sideWidth;
  }
  const propsWidth = width("--db-props-w");
  if (propsWidth !== undefined) {
    memory.propsWidth = propsWidth;
  }
  if (
    shell.autoPalette &&
    sideWidth === undefined &&
    propsWidth === undefined &&
    !memory.propsCollapsed &&
    memory.workspace === "form"
  ) {
    return;
  }
  writePanelMemory(shell.persistKey, memory);
}
