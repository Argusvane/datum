/**
 * The phone tier: the one top row, the bottom bar and its More overflow, the sheets that stand in
 * for the drawers (one at a time, with their handle and gestures) and Try it's results sheet.
 * Functions over the builder element, which keeps which sheet is up.
 */
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { PRIMARY_BUILDER_MODE, type BuilderDocument, type BuilderMode } from "../builder-modes.js";
import type { DatumBuilderCanvasElement, DatumBuilderFormPanelElement, DatumBuilderPropertiesElement, DatumBuilderToolbarElement } from "../builder-panels.js";
import type { DatumBuilderOutlineElement } from "../builder-outline.js";
import type { DatumBuilderFormFieldsElement } from "../builder-form-fields-panel.js";
import { PHONE_BOTTOM_BAR_MAX, PHONE_BOTTOM_ORDER, RESULTS_SHEET_STYLES } from "../phone-styles.js";
import { attachSheetGestures, sheetBodyScrolled } from "../sheet-gestures.js";
import { phoneMenuButtonName } from "../phone-menu.js";
import type { BuilderFeature } from "../builder-features.js";
import type { DatumBuilderPaletteElement } from "../../palette/command-palette.js";
import type { DatumBuilderOverviewElement } from "../../overview/overview-surface.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel } from "./element-types.js";
import { type BuilderWorkspace, isDesignerWorkspace } from "./workspace-ids.js";
import { documentKind } from "./document-words.js";
import { SHELL_PANELS, panelLabel } from "./strip-panels.js";

/** The sheet up on a phone: one at a time. */
export type PhoneSheet = "menu" | "more" | "results" | "surface" | "side" | "props";

/** The host's bar slots, which a phone moves into its menu drawer (spec 3.6). */
export const PHONE_HOST_SLOTS: readonly string[] = ["canvas-actions", "toolbar", "history", "comments", "publish", "account"];

/** What the phone tier reads and drives on the builder element. */
export interface PhoneTierHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  toolbarEl: DatumBuilderToolbarElement;
  outlineEl: DatumBuilderOutlineElement;
  fieldsEl: DatumBuilderFormFieldsElement;
  canvasEl: DatumBuilderCanvasElement;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelHost: HTMLElement | undefined;
  variablesPanelHost: HTMLElement | undefined;
  testsPanelHost: HTMLElement | undefined;
  wrapEl: HTMLDivElement;
  modeActionsEl: HTMLElement;
  activeMode: BuilderMode;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  workspaceProblemsValue: Partial<Record<BuilderWorkspace, number>>;
  logicEl: DatumBuilderLogicElement | undefined;
  readonly words: BuilderWords;
  paletteEl: DatumBuilderPaletteElement | undefined;
  overviewEl: DatumBuilderOverviewElement | undefined;
  dataEl: DatumBuilderDataElement | undefined;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  printEl: DatumBuilderPrintElement | undefined;
  phone: boolean;
  phoneTouched: boolean;
  menuOpen: boolean;
  moreOpen: boolean;
  resultsOpen: boolean;
  readonly surfaceSheets: Set<Element>;
  sheetKind: PhoneSheet | undefined;
  sheetOpener: HTMLElement | undefined;
  readonly tallSheets: Set<string>;
  readonly shortSheets: Set<string>;
  smallPhone: boolean;
  sheetGestureKind: PhoneSheet | undefined;
  sheetGestureOff: Array<() => void>;
  resultsSheetStyles: CSSStyleSheet | undefined;
  resultsTall: boolean;
  moreItems: HTMLElement[];
  hostSlotHomes: Array<{ part: HTMLElement; marker: Comment }>;
  saveStateValue: "saved" | "unsaved" | undefined;
  workspaceLabel(id: BuilderWorkspace): string;
  modeLabel(mode: BuilderMode): string;
  featureEnabled(feature: BuilderFeature): boolean;
  textKey(key: BuilderTextKey): BuilderTextKey;
  backToOverview(): void;
  canvasTryable(): boolean;
  shownDeep(element: Element | undefined): boolean;
  syncDocumentLock(): void;
  hostPanels(): HTMLElement[];
  hostStripItems(): HTMLElement[];
  switchPanel(panel: DatumBuilderPanel | undefined): void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  foldInspector(collapsed: boolean): void;
  syncMenuHostSection(): void;
  workspaceCount(id: BuilderWorkspace): number;
  syncPhone(): void;
  syncTopRow(): void;
  syncSheets(): void;
  disposeSheetGestures(): void;
  deepActiveElement(): HTMLElement | undefined;
  closeSheet(): void;
  toggleTryIt(): void;
  setResults(open: boolean): void;
  fitDesignerSoon(): void;
  closeMore(): void;
  openMenu(): void;
  closeMenu(): void;
  onMenuGo(row: HTMLElement): void;
  documentTabs(): Array<{ mode: BuilderMode; document?: BuilderDocument }>;
  isTabSelected(tab: { mode: BuilderMode; document?: BuilderDocument }): boolean;
  placeModeActions(mode?: BuilderMode | undefined): void;
}

/** A phone's sheets go with a workspace switch: the drawer, More, Try it and its results, and the inspector. */
export function putPhoneSheetsAway(shell: PhoneTierHost): void {
  shell.menuOpen = false;
  shell.rootNode.querySelector<HTMLElement>("[data-menu-drawer]")?.toggleAttribute("hidden", true);
  shell.moreOpen = false;
  shell.rootNode.querySelector<HTMLElement>("[data-more-sheet]")?.toggleAttribute("hidden", true);
  if (shell.resultsOpen) {
    shell.resultsOpen = false;
    shell.canvasEl?.removeAttribute("data-results-open");
  }
  if (shell.canvasEl?.previewing) {
    shell.canvasEl.previewing = false;
  }
  if (shell.propertiesEl && !shell.propertiesEl.collapsed) {
    shell.foldInspector(true);
  }
}

/**
 * The bar's cue that the form is unsaved: a dot and its words, in view (the tooltip
 * repeats them), drawn here from `saveState` rather than slotted in by the host element, so
 * the host's `history` slot stays the page's own (a phone's drawer lists that slot's items under
 * "From the page"). Shown only while the state is `"unsaved"`.
 */
export function syncSaveCue(shell: PhoneTierHost): void {
  const cue = shell.rootNode?.querySelector<HTMLElement>("[data-save-cue]");
  if (!cue) {
    return;
  }
  // The words are read each time (not left to the markup): a language change reaches them here.
  const words = shell.words.text("shell.menu.unsaved");
  cue.title = words;
  const text = cue.querySelector<HTMLElement>("[data-save-cue-text]");
  if (text && text.textContent !== words) {
    text.textContent = words;
  }
  cue.hidden = shell.saveStateValue !== "unsaved";
}

/** Turns the phone tier on or off: the parts are told, the host's bar slots move, the sheets put away. */
export function setPhone(shell: PhoneTierHost, on: boolean): void {
  if (on === shell.phone || !shell.wrapEl) {
    return;
  }
  shell.phone = on;
  shell.phoneTouched = true;
  shell.wrapEl.toggleAttribute("data-phone", on);
  if (on) {
    // A phone opens on a clear canvas: no sheet until the author asks for one.
    if (shell.activePanel !== undefined) {
      shell.setPanel(undefined);
    }
    shell.foldInspector(true);
  } else {
    shell.menuOpen = false;
    shell.moreOpen = false;
    shell.resultsOpen = false;
    shell.canvasEl?.removeAttribute("data-results-open");
    shell.rootNode.querySelector<HTMLElement>("[data-menu-drawer]")?.toggleAttribute("hidden", true);
    shell.rootNode.querySelector<HTMLElement>("[data-more-sheet]")?.toggleAttribute("hidden", true);
  }
  applyPhoneToParts(shell);
  shell.placeModeActions();
  moveHostSlots(shell, on);
  shell.syncPhone();
  if (on && shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    shell.fitDesignerSoon();
  }
}

/** Every part with a look of its own reads the tier from its own attribute (its shadow root cannot see the shell's). */
export function applyPhoneToParts(shell: PhoneTierHost): void {
  const on = shell.phone;
  for (const part of [
    shell.canvasEl,
    shell.propertiesEl,
    shell.toolbarEl,
    shell.outlineEl,
    shell.fieldsEl,
    shell.formSettingsEl,
    shell.chromePanelHost,
    shell.variablesPanelHost,
    shell.testsPanelHost,
    shell.logicEl,
    shell.dataEl,
    shell.languagesEl,
    shell.printEl,
    shell.overviewEl,
    shell.paletteEl
  ]) {
    part?.toggleAttribute("data-phone", on);
  }
  // On a phone the inspector and the Form panels sit in a sheet with a frame of their own, not as floating cards.
  for (const part of [shell.propertiesEl, shell.formSettingsEl, shell.chromePanelHost]) {
    part?.toggleAttribute("data-floating", !on);
  }
}

/**
 * The host's bar controls (the slots) and a mode's own actions move into the menu
 * drawer on a phone, a marker left where each stood, and back again when the shell widens.
 * The slots move, not what is slotted: the host's elements stay where the host put them.
 */
export function moveHostSlots(shell: PhoneTierHost, on: boolean): void {
  const host = shell.rootNode.querySelector<HTMLElement>("[data-menu-host]");
  if (!host) {
    return;
  }
  if (on && shell.hostSlotHomes.length === 0) {
    const parts: HTMLElement[] = [
      ...PHONE_HOST_SLOTS.map((name) => shell.rootNode.querySelector<HTMLElement>(`.bar-end slot[name="${name}"]`)).filter((slot): slot is HTMLElement => slot !== null),
      ...(shell.modeActionsEl ? [shell.modeActionsEl] : [])
    ];
    for (const part of parts) {
      const marker = document.createComment("phone");
      part.before(marker);
      host.append(part);
      shell.hostSlotHomes.push({ part, marker });
    }
  } else if (!on) {
    for (const { part, marker } of shell.hostSlotHomes) {
      marker.replaceWith(part);
    }
    shell.hostSlotHomes = [];
  }
  shell.syncMenuHostSection();
}

/** The drawer's "From the page" section shows only when the host put something in one of its slots. */
export function syncMenuHostSection(shell: PhoneTierHost): void {
  const section = shell.rootNode.querySelector<HTMLElement>("[data-menu-host-section]");
  const host = shell.rootNode.querySelector<HTMLElement>("[data-menu-host]");
  if (!section || !host) {
    return;
  }
  const filled =
    shell.phone &&
    ([...host.querySelectorAll("slot")].some((slot) => slot.assignedElements({ flatten: true }).length > 0) || (shell.modeActionsEl?.childElementCount ?? 0) > 0);
  section.hidden = !filled;
}

/** The count a workspace shows: the reported problems, and for Data the form's data-key clashes. */
export function workspaceCount(shell: PhoneTierHost, id: BuilderWorkspace): number {
  return (shell.workspaceProblemsValue[id] ?? 0) + (id === "data" ? shell.ctrl.dataKeyProblems().length : 0);
}

/** Brings the phone's parts up to date: the top row, the bottom bar, the sheet that is up. */
export function syncPhone(shell: PhoneTierHost): void {
  if (!shell.wrapEl || (!shell.phone && !shell.phoneTouched)) {
    return;
  }
  shell.syncTopRow();
  syncBottomBar(shell);
  shell.syncSheets();
  if (!shell.phone) {
    shell.phoneTouched = false;
  }
}

/** The top row (spec 3.1): Menu named by the workspace and its problems, or a designer's back title. */
export function syncTopRow(shell: PhoneTierHost): void {
  if (!shell.phone || !shell.wrapEl) {
    return;
  }
  const id = shell.workspaceValue;
  const label = shell.workspaceLabel(id);
  const count = shell.workspaceCount(id);
  const button = shell.rootNode.querySelector<HTMLElement>("[data-menu-open]");
  const labelEl = shell.rootNode.querySelector<HTMLElement>("[data-menu-open-label]");
  const chip = shell.rootNode.querySelector<HTMLElement>("[data-menu-open-count]");
  if (labelEl && labelEl.textContent !== label) {
    labelEl.textContent = label;
  }
  if (chip) {
    chip.hidden = count === 0;
    chip.textContent = count > 0 ? String(count) : "";
  }
  button?.setAttribute("aria-label", phoneMenuButtonName(label, count, shell.words));
  button?.setAttribute("aria-expanded", String(shell.menuOpen));
  const designer = shell.activeMode.id !== PRIMARY_BUILDER_MODE;
  shell.wrapEl.toggleAttribute("data-designer", designer);
  const back = shell.rootNode.querySelector<HTMLElement>("[data-document-back]");
  if (!back) {
    return;
  }
  back.hidden = !designer;
  if (!designer) {
    return;
  }
  const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
  const name = active?.document?.label ?? shell.modeLabel(shell.activeMode);
  const kind = [active ? documentKind(shell.activeMode, active.document, shell.words) : "", active?.document?.isDefault === true ? shell.words.text("shell.doc.default") : ""].filter(Boolean).join(" · ");
  const overview = shell.words.text(isDesignerWorkspace(id) ? (id === "pdf" ? "shell.phone.place.layouts" : "shell.phone.place.journeys") : "shell.phone.place.overview");
  back.querySelector<HTMLElement>("[data-document-back-name]")!.textContent = name;
  back.querySelector<HTMLElement>("[data-document-back-kind]")!.textContent = kind;
  // The name is the visible title, then the hidden "Back to ..." (WCAG 2.5.3, Label in Name: the
  // visible words come first and in order, so no aria-label that rewrites them).
  back.querySelector<HTMLElement>("[data-document-back-place]")!.textContent = shell.words.text("shell.phone.backPlace", { place: overview });
  back.title = shell.words.text("shell.phone.backTitle", { place: overview });
}

/** What the bottom bar can hold, in the DOM's order: the rail's Add, the strip's items, the host's, Try it. */
export function bottomBarItems(shell: PhoneTierHost): HTMLElement[] {
  const one = (selector: string): HTMLElement[] => {
    const found = shell.rootNode.querySelector<HTMLElement>(selector);
    return found ? [found] : [];
  };
  return [...one("[data-rail-more]"), ...shell.rootNode.querySelectorAll<HTMLElement>("[data-strip] [data-panel]"), ...shell.hostStripItems(), ...one("[data-bottom-try]")];
}

export function bottomKey(shell: PhoneTierHost, item: HTMLElement): string {
  if (item.dataset.railMore !== undefined) {
    return "add";
  }
  if (item.dataset.bottomTry !== undefined) {
    return "try";
  }
  if (item.getRootNode() !== shell.rootNode) {
    return "host";
  }
  return item.dataset.panel ?? "host";
}

/**
 * The bottom bar (spec 3.4): the workspace's items in the phone's order, at most four, the rest
 * behind More. While trying the form, Results takes More's place. Script places them (an inline
 * order) and marks the overflow; everything else is the phone's CSS.
 */
export function syncBottomBar(shell: PhoneTierHost): void {
  const items = bottomBarItems(shell);
  const tryButton = shell.rootNode.querySelector<HTMLElement>("[data-bottom-try]");
  const results = shell.rootNode.querySelector<HTMLElement>("[data-bottom-results]");
  const more = shell.rootNode.querySelector<HTMLElement>("[data-bottom-more]");
  const railMore = shell.rootNode.querySelector<HTMLButtonElement>("[data-rail-more]");
  const components = shell.rootNode.querySelector<HTMLElement>('[data-strip] [data-panel="components"]');
  for (const item of items) {
    item.style.removeProperty("order");
    if (item.hasAttribute("data-bottom-overflow") && item.getRootNode() !== shell.rootNode) {
      item.style.removeProperty("display");
    }
    item.removeAttribute("data-bottom-overflow");
    item.toggleAttribute("data-bottom-item", shell.phone && item.getRootNode() !== shell.rootNode);
  }
  if (!tryButton || !results || !more) {
    return;
  }
  if (!shell.phone) {
    tryButton.hidden = true;
    results.hidden = true;
    more.hidden = true;
    shell.moreItems = [];
    if (railMore) {
      railMore.disabled = false;
      railMore.setAttribute("aria-label", shell.words.text("shell.rail.all"));
    }
    components?.setAttribute("aria-label", shell.words.text("components.title"));
    return;
  }
  // Try it on every canvas that has it: the Form's and a designer's open document.
  const tryable = shell.canvasTryable();
  const trying = tryable && shell.canvasEl?.previewing === true;
  tryButton.hidden = !tryable;
  tryButton.setAttribute("aria-pressed", String(trying));
  // Results are the Try it panel's phone form: no panel (the `try-it` feature left out), no Results.
  results.hidden = !trying || !shell.featureEnabled("try-it");
  results.setAttribute("aria-expanded", String(shell.resultsOpen));
  // The words on the bar are the names said (WCAG 2.5.3): the rail's button reads Add here.
  if (railMore) {
    railMore.disabled = trying;
    railMore.setAttribute("aria-label", shell.words.text("shell.rail.label"));
    // The rail's one Tab stop is Add: the typed buttons it would otherwise rove to are not drawn here.
    for (const button of shell.rootNode.querySelectorAll<HTMLElement>("[data-add-rail] button")) {
      button.tabIndex = button === railMore ? 0 : -1;
    }
  }
  components?.setAttribute("aria-label", shell.words.text("shell.rail.label"));
  const railShown = shell.rootNode.querySelector<HTMLElement>("[data-add-rail]")?.hidden === false;
  const shown = items
    .filter((item) => !item.hidden && !item.hasAttribute("data-out-of-workspace") && (item !== railMore || railShown))
    .sort((a, b) => (PHONE_BOTTOM_ORDER[bottomKey(shell, a)] ?? PHONE_BOTTOM_ORDER.host!) - (PHONE_BOTTOM_ORDER[bottomKey(shell, b)] ?? PHONE_BOTTOM_ORDER.host!));
  shown.forEach((item, index) => item.style.setProperty("order", String(index)));
  results.style.setProperty("order", "90");
  more.style.setProperty("order", "91");
  const room = trying || shown.length > PHONE_BOTTOM_BAR_MAX ? PHONE_BOTTOM_BAR_MAX - 1 : shown.length;
  const overflow = shown.slice(room);
  for (const item of overflow) {
    item.setAttribute("data-bottom-overflow", "");
    // A host's item is styled by the host: hidden inline, so no class of its own brings it back.
    if (item.getRootNode() !== shell.rootNode) {
      item.style.setProperty("display", "none");
    }
  }
  shell.moreItems = overflow;
  more.hidden = trying || overflow.length === 0;
  more.setAttribute("aria-expanded", String(shell.moreOpen));
  if (more.hidden && shell.moreOpen) {
    shell.closeMore();
  }
}

/** The sheet up on a phone, if any; one at a time, in this order of precedence. */
export function currentSheet(shell: PhoneTierHost): PhoneSheet | undefined {
  if (!shell.phone || !shell.wrapEl) {
    return undefined;
  }
  if (shell.menuOpen) {
    return "menu";
  }
  if (shell.moreOpen) {
    return "more";
  }
  if (shell.resultsOpen) {
    return "results";
  }
  if ([...shell.surfaceSheets].some((surface) => surface.isConnected && !surface.closest("[hidden]"))) {
    return "surface";
  }
  if (shell.activePanel !== undefined) {
    return "side";
  }
  const workspace = shell.workspaceValue;
  const inspectorShown =
    !shell.propertiesEl.collapsed &&
    !shell.wrapEl.hasAttribute("data-no-selection") &&
    !shell.wrapEl.hasAttribute("data-trying") &&
    !shell.wrapEl.hasAttribute("data-overview") &&
    workspace !== "logic" &&
    workspace !== "data" &&
    workspace !== "languages" &&
    workspace !== "print";
  return inspectorShown ? "props" : undefined;
}

/** Whether a framed sheet is at full height: the author raised it, or a small phone opens it so. */
export function sheetIsTall(shell: PhoneTierHost, key: string): boolean {
  return shell.tallSheets.has(key) || (shell.smallPhone && !shell.shortSheets.has(key));
}

/** Raises or lowers the sheet that is up, remembered for this page. */
export function setSheetTall(shell: PhoneTierHost, tall: boolean): void {
  const key = sheetKey(shell, shell.sheetKind);
  if (tall) {
    shell.shortSheets.delete(key);
    shell.tallSheets.add(key);
  } else {
    shell.tallSheets.delete(key);
    shell.shortSheets.add(key);
  }
  shell.syncSheets();
}

/** The key a sheet's height is remembered under, for this page only. */
export function sheetKey(shell: PhoneTierHost, kind: PhoneSheet | undefined): string {
  return kind === "side" ? `side:${shell.activePanel ?? ""}` : (kind ?? "");
}

/**
 * Draws the sheet that is up (spec 3.5): the scrim, the handle row, its height, its dialog
 * semantics, everything behind it inert, and focus into it and back to what opened it.
 */
export function syncSheets(shell: PhoneTierHost): void {
  const wrap = shell.wrapEl;
  if (!wrap) {
    return;
  }
  const kind = currentSheet(shell);
  const previous = shell.sheetKind;
  shell.sheetKind = kind;
  if (kind) {
    wrap.dataset.sheet = kind;
  } else {
    delete wrap.dataset.sheet;
  }
  const framed = kind === "side" || kind === "props";
  const head = shell.rootNode.querySelector<HTMLElement>("[data-sheet-head]");
  const tall = framed && sheetIsTall(shell, sheetKey(shell, kind));
  wrap.toggleAttribute("data-sheet-tall", tall);
  if (head) {
    head.hidden = !framed;
    const grab = head.querySelector<HTMLElement>("[data-sheet-grab]");
    grab?.setAttribute("aria-expanded", String(tall));
    grab?.setAttribute("aria-label", shell.words.text(tall ? "shell.sheet.grabTall" : "shell.sheet.grab"));
    head.querySelector<HTMLElement>("[data-sheet-close]")?.setAttribute("aria-label", kind === "props" ? shell.words.text("shell.sheet.closeSettings") : shell.words.text("shell.sheet.closeNamed", { name: sheetLabel(shell) }));
  }
  // Dialog semantics while a sheet, the column's own role otherwise.
  const side = shell.rootNode.querySelector<HTMLElement>("[data-side]");
  if (side) {
    if (kind === "side") {
      side.setAttribute("role", "dialog");
      side.setAttribute("aria-modal", "true");
      side.setAttribute("aria-label", sheetLabel(shell));
    } else if (side.getAttribute("role") === "dialog") {
      side.setAttribute("role", "tabpanel");
      side.removeAttribute("aria-modal");
      side.removeAttribute("aria-label");
    }
  }
  const props = shell.propertiesEl;
  if (props) {
    if (kind === "props") {
      props.setAttribute("role", "dialog");
      props.setAttribute("aria-modal", "true");
      props.setAttribute("aria-label", shell.words.text("shell.sheet.settings"));
    } else if (props.getAttribute("role") === "dialog") {
      props.removeAttribute("role");
      props.removeAttribute("aria-modal");
      props.removeAttribute("aria-label");
    }
  }
  syncResultsSheet(shell, kind === "results");
  syncSheetGestures(shell, kind);
  shell.syncDocumentLock();
  // Nothing behind the sheet is reachable (Focus Not Obscured): the scrim covers it, inert keeps the keys off it.
  const bar = shell.rootNode.querySelector<HTMLElement>("[data-shell=bar]");
  const body = shell.rootNode.querySelector<HTMLElement>(".body");
  const rails = shell.rootNode.querySelector<HTMLElement>("[data-rails]");
  const hosts = [...shell.rootNode.querySelectorAll<HTMLElement>(".logic-host")];
  const behind: Record<PhoneSheet, Array<HTMLElement | null | undefined>> = {
    menu: [bar, body],
    more: [bar, body],
    side: [bar, rails, shell.canvasEl, props, ...hosts],
    props: [bar, rails, shell.canvasEl, side, ...hosts],
    results: [bar, rails],
    surface: [bar, rails]
  };
  const inert = new Set(kind ? behind[kind] : []);
  for (const part of [bar, body, rails, side, props, shell.canvasEl, ...hosts]) {
    if (part && part.hasAttribute("inert") !== inert.has(part)) {
      part.toggleAttribute("inert", inert.has(part));
    }
  }
  if (kind === previous) {
    return;
  }
  if (previous === undefined && kind !== undefined) {
    shell.sheetOpener = shell.deepActiveElement();
  }
  if (kind === "menu") {
    shell.rootNode.querySelector<HTMLElement>("[data-menu-title]")?.focus({ preventScroll: true });
  } else if (kind === "more") {
    shell.rootNode.querySelector<HTMLElement>("[data-more-title]")?.focus({ preventScroll: true });
  } else if (kind === "side" && side && !side.contains(shell.rootNode.activeElement)) {
    side.focus({ preventScroll: true });
  } else if (kind === "results") {
    focusResultsSheet(shell);
  } else if (kind === undefined && previous !== undefined) {
    const opener = shell.sheetOpener;
    shell.sheetOpener = undefined;
    returnFocus(shell, opener);
  }
}

/**
 * Gives focus back after the last sheet goes: to what opened it, else (that is hidden now,
 * the tier having left the phone, or gone) to the nearest control the shell still draws,
 * so focus never falls to the page.
 */
export function returnFocus(shell: PhoneTierHost, opener: HTMLElement | undefined): void {
  const fallbacks = [
    shell.phone ? "[data-menu-open]" : "[data-workspace-menu]",
    "[data-workspace-tab][aria-selected=true]",
    "[data-document-menu]",
    "[data-strip] [data-panel]"
  ].map((selector) => shell.rootNode.querySelector<HTMLElement>(selector));
  for (const target of [opener, ...fallbacks]) {
    if (target?.isConnected && !target.closest("[inert]") && shell.shownDeep(target)) {
      target.focus({ preventScroll: true });
      if (shell.deepActiveElement() === target) {
        return;
      }
    }
  }
}

/** The Try it results sheet's own panel, in the canvas's shadow root (it is redrawn there, so asked for each time). */
export function resultsPanel(shell: PhoneTierHost): HTMLElement | undefined {
  return shell.canvasEl?.shadowRoot?.querySelector<HTMLElement>("[data-try-panel]") ?? undefined;
}

/** Moves focus into the results sheet, to its title (the same place Try again sends it). */
export function focusResultsSheet(shell: PhoneTierHost): void {
  const focus = (): boolean => {
    const title = resultsPanel(shell)?.querySelector<HTMLElement>("[data-try-sheet-title]");
    title?.focus({ preventScroll: true });
    return title !== undefined && title !== null && shell.canvasEl.shadowRoot?.activeElement === title;
  };
  // The panel may only just have been shown: one more try on the next frame.
  if (!focus() && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (shell.sheetKind === "results") {
        focus();
      }
    });
  }
}

/**
 * The results sheet as a dialog, like the other sheets: role, modal, its
 * title for a name (the catalog's words if the panel has no title yet), and its look adopted
 * into the canvas's shadow root, which the shell cannot style from outside.
 */
export function syncResultsSheet(shell: PhoneTierHost, on: boolean): void {
  const canvas = shell.canvasEl;
  if (canvas) {
    // The grabber is drawn by the canvas, from these (it redraws the panel): height and words.
    canvas.toggleAttribute("data-results-tall", on && shell.resultsTall);
    canvas.setAttribute("data-grab-label", shell.words.text("shell.sheet.grab"));
    canvas.setAttribute("data-grab-label-tall", shell.words.text("shell.sheet.grabTall"));
  }
  const panel = resultsPanel(shell);
  if (!panel) {
    return;
  }
  const grab = panel.querySelector<HTMLElement>("[data-try-grab]");
  if (grab) {
    const tall = on && shell.resultsTall;
    grab.setAttribute("aria-expanded", String(tall));
    grab.setAttribute("aria-label", shell.words.text(tall ? "shell.sheet.grabTall" : "shell.sheet.grab"));
  }
  if (on) {
    const root = shell.canvasEl.shadowRoot!;
    if (shell.resultsSheetStyles === undefined && typeof CSSStyleSheet === "function") {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(RESULTS_SHEET_STYLES);
        shell.resultsSheetStyles = sheet;
      } catch {
        // No constructable sheets here: the sheet keeps the canvas's own look, without the pill.
      }
    }
    const adopted = shell.resultsSheetStyles;
    if (adopted && Array.isArray(root.adoptedStyleSheets) && !root.adoptedStyleSheets.includes(adopted)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, adopted];
    }
    const title = panel.querySelector<HTMLElement>("[data-try-sheet-title]");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", shell.words.text(shell.textKey("shell.sheet.results")));
    if (title) {
      title.id = title.id || "try-sheet-title";
      panel.setAttribute("aria-labelledby", title.id);
    }
  } else if (panel.getAttribute("role") === "dialog") {
    panel.removeAttribute("role");
    panel.removeAttribute("aria-modal");
    panel.removeAttribute("aria-labelledby");
    panel.setAttribute("aria-label", shell.words.text(shell.textKey("shell.sheet.try")));
  }
}

/** Takes the gestures off the sheet they were on. */
export function disposeSheetGestures(shell: PhoneTierHost): void {
  for (const off of shell.sheetGestureOff) {
    off();
  }
  shell.sheetGestureOff = [];
  shell.sheetGestureKind = undefined;
}

/**
 * Drag, fling and swipe for the sheet that is up: attached when it
 * comes up, taken away when it goes. The handle row follows a drag by pointer events; a body
 * scrolled to its top follows a swipe down by touch events. Both end in the sheet's own
 * close path, so unapplied edits are asked about as they are for its Close button.
 */
export function syncSheetGestures(shell: PhoneTierHost, kind: PhoneSheet | undefined): void {
  if (kind === shell.sheetGestureKind) {
    return;
  }
  shell.disposeSheetGestures();
  shell.sheetGestureKind = kind;
  const root = shell.rootNode;
  const off = shell.sheetGestureOff;
  const dismiss = (): void => shell.closeSheet();
  if (kind === "side" || kind === "props") {
    const head = root.querySelector<HTMLElement>("[data-sheet-head]");
    const panel = kind === "side" ? root.querySelector<HTMLElement>("[data-side]") : shell.propertiesEl;
    if (head && panel) {
      const common = {
        onDismiss: dismiss,
        onExpand: (): void => setSheetTall(shell, true),
        onCollapse: (): void => setSheetTall(shell, false),
        isExpanded: (): boolean => sheetIsTall(shell, sheetKey(shell, shell.sheetKind)),
        follow: [head]
      };
      off.push(attachSheetGestures(panel, { ...common, handle: head, grab: head.querySelector<HTMLElement>("[data-sheet-grab]") }));
      off.push(attachSheetGestures(panel, { ...common, handle: panel, input: "touch" }));
    }
  } else if (kind === "more") {
    const sheet = root.querySelector<HTMLElement>("[data-more-sheet]");
    const head = sheet?.querySelector<HTMLElement>(".more-head");
    const list = sheet?.querySelector<HTMLElement>("[data-more-list]");
    if (sheet && head && list) {
      off.push(attachSheetGestures(sheet, { handle: head, onDismiss: dismiss }));
      off.push(attachSheetGestures(sheet, { handle: list, onDismiss: dismiss, input: "touch" }));
    }
  } else if (kind === "menu") {
    const drawer = root.querySelector<HTMLElement>("[data-menu-drawer]");
    if (drawer) {
      // Toward the edge it came from: left, or right in a right-to-left page.
      const rtl = typeof getComputedStyle === "function" && getComputedStyle(drawer).direction === "rtl";
      off.push(attachSheetGestures(drawer, { handle: drawer, onDismiss: dismiss, direction: rtl ? "right" : "left" }));
    }
  } else if (kind === "results") {
    // The sheet lives in the canvas's shadow root and is redrawn there: listen on the canvas, find the panel each time.
    const inPanel = (path: readonly EventTarget[]): boolean => path.some((node) => node instanceof Element && node.hasAttribute("data-try-panel"));
    const inHead = (path: readonly EventTarget[]): boolean => path.some((node) => node instanceof Element && node.classList.contains("try-sheet-head"));
    const onGrab = (path: readonly EventTarget[]): boolean => path.some((node) => node instanceof Element && node.hasAttribute("data-try-grab"));
    const elements = (): readonly HTMLElement[] => {
      const panel = resultsPanel(shell);
      return panel ? [panel] : [];
    };
    const setTall = (tall: boolean): void => {
      shell.resultsTall = tall;
      syncResultsSheet(shell, true);
    };
    // The grabber is a real button: pointer events on it (touch-action none by its style), tap toggles tall, a drag down puts the sheet away, a drag up raises it.
    off.push(
      attachSheetGestures(shell.canvasEl, {
        handle: shell.canvasEl,
        elements,
        startFilter: (path) => inPanel(path) && onGrab(path),
        isGrab: onGrab,
        touchAction: null,
        isExpanded: () => shell.resultsTall,
        onExpand: () => setTall(true),
        onCollapse: () => setTall(false),
        onDismiss: dismiss
      })
    );
    // Keyboard (and assistive) clicks on the grabber toggle too; a tap the gesture answered never gets here.
    const onClick = (event: Event): void => {
      if (onGrab(event.composedPath())) {
        setTall(!shell.resultsTall);
      }
    };
    shell.canvasEl.addEventListener("click", onClick);
    off.push(() => shell.canvasEl.removeEventListener("click", onClick));
    off.push(
      attachSheetGestures(shell.canvasEl, {
        handle: shell.canvasEl,
        input: "touch",
        elements,
        startFilter: (path) => inPanel(path) && !onGrab(path),
        canDrag: (path) => inHead(path) || !sheetBodyScrolled(path, shell.canvasEl),
        onDismiss: dismiss
      })
    );
  }
}

/** The open side panel's name, for its sheet's dialog and close button. */
export function sheetLabel(shell: PhoneTierHost): string {
  const panel = SHELL_PANELS.find((entry) => entry.id === shell.activePanel);
  if (panel) {
    return panelLabel(panel, shell.words);
  }
  const hosted = shell.hostPanels().find((element) => element.dataset.panel === shell.activePanel);
  return hosted?.getAttribute("aria-label") ?? hosted?.dataset.panel ?? shell.words.text("shell.sheet.panelFallback");
}

/** The element with focus, through every shadow root on the way down; the host's own light DOM too. */
export function deepActiveElement(shell: PhoneTierHost): HTMLElement | undefined {
  let element: Element | null = shell.rootNode.activeElement;
  if (!element) {
    const outside = document.activeElement;
    return outside && outside !== shell && shell.contains(outside) ? (outside as HTMLElement) : undefined;
  }
  while (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  return (element as HTMLElement | null) ?? undefined;
}

/** Puts away the sheet that is up, as its close button would: a panel or the inspector asks about unapplied edits first. */
export function closeSheet(shell: PhoneTierHost): void {
  switch (shell.sheetKind) {
    case "menu":
      shell.closeMenu();
      return;
    case "more":
      shell.closeMore();
      return;
    case "results":
      shell.setResults(false);
      return;
    case "side":
      shell.switchPanel(undefined);
      return;
    case "props":
      shell.activeMode.controller.requestLeave(() => shell.foldInspector(true));
      return;
    default:
      return;
  }
}

/** The phone's own controls; answers whether the click was one of theirs. */
export function onPhoneClick(shell: PhoneTierHost, has: (key: string) => HTMLElement | undefined): boolean {
  if (has("menuOpen")) {
    if (shell.menuOpen) {
      shell.closeMenu();
    } else {
      shell.openMenu();
    }
    return true;
  }
  if (has("menuClose")) {
    shell.closeMenu();
    return true;
  }
  const go = has("menuGo");
  if (go) {
    shell.onMenuGo(go);
    return true;
  }
  const keep = has("menuRemoveKeep");
  if (keep) {
    const note = keep.closest("[data-remove-note]");
    (note?.previousElementSibling as HTMLElement | null)?.focus();
    note?.remove();
    return true;
  }
  if (has("scrim")) {
    shell.closeSheet();
    return true;
  }
  if (has("documentBack")) {
    shell.backToOverview();
    return true;
  }
  if (has("sheetGrab")) {
    // The handle by keyboard or a click without a pointer; a tap or a drag is the gestures' (sheet-gestures.ts).
    setSheetTall(shell, !sheetIsTall(shell, sheetKey(shell, shell.sheetKind)));
    return true;
  }
  if (has("sheetClose")) {
    shell.closeSheet();
    return true;
  }
  if (has("moreClose")) {
    shell.closeMore();
    return true;
  }
  const moreGo = has("moreGo");
  if (moreGo) {
    const item = shell.moreItems[Number(moreGo.dataset.moreGo)];
    shell.closeMore();
    // The item itself answers, as it would on the bar: a shell panel, a host's launcher.
    item?.click();
    return true;
  }
  if (has("bottomTry")) {
    shell.toggleTryIt();
    return true;
  }
  if (has("bottomResults")) {
    shell.setResults(!shell.resultsOpen);
    return true;
  }
  if (has("bottomMore")) {
    if (shell.moreOpen) {
      shell.closeMore();
    } else {
      openMore(shell);
    }
    return true;
  }
  return false;
}

/** Try it's results as a sheet over the live form (spec 4.7). */
export function setResults(shell: PhoneTierHost, open: boolean): void {
  const next = open && shell.phone && shell.featureEnabled("try-it");
  if (next === shell.resultsOpen) {
    return;
  }
  shell.resultsOpen = next;
  shell.canvasEl?.toggleAttribute("data-results-open", next);
  shell.syncPhone();
}

/** A PDF page drawn to fit a phone's width: after the designer has drawn it. */
export function fitDesignerSoon(shell: PhoneTierHost): void {
  setTimeout(() => {
    if (shell.phone && shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
      // The canvas fits a fixed sheet wider than itself on its own; this is the
      // phone's nudge once the designer has drawn.
      shell.canvasEl?.fitIfOverflowing();
    }
  }, 0);
}

export function openMore(shell: PhoneTierHost): void {
  const list = shell.rootNode.querySelector<HTMLElement>("[data-more-list]");
  const sheet = shell.rootNode.querySelector<HTMLElement>("[data-more-sheet]");
  if (!list || !sheet || !shell.phone) {
    return;
  }
  list.innerHTML = shell.moreItems
    .map((item, index) => {
      const label = item.getAttribute("aria-label") ?? item.getAttribute("title") ?? item.textContent?.trim() ?? "";
      const glyph =
        item.getRootNode() === shell.rootNode
          ? (item.querySelector(".glyph")?.innerHTML ?? "")
          : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false"><path d="M4 4h16v16H4zM4 9h16"></path></svg>`;
      return `<button type="button" class="more-row" data-more-go="${index}"><span class="more-row-icon" aria-hidden="true">${glyph}</span><span class="more-row-label">${escapeHtml(label)}</span></button>`;
    })
    .join("");
  sheet.hidden = false;
  shell.moreOpen = true;
  shell.syncPhone();
}

export function closeMore(shell: PhoneTierHost): void {
  if (!shell.moreOpen) {
    return;
  }
  shell.moreOpen = false;
  shell.rootNode.querySelector<HTMLElement>("[data-more-sheet]")?.toggleAttribute("hidden", true);
  shell.syncPhone();
}
