/**
 * The shell's markup and its wiring: the bar, the strip, the side column, the canvas and the
 * inspector drawn into the element's shadow root, the listeners they need, the component rail
 * and the host's own strip items and panels. Functions over the builder element, which keeps
 * the parts this draws and the generation each build stamps.
 */
import type { PdfConfiguration } from "../../../core/schema/pdf-layout.js";
import type { BuilderWords, BuilderTextCatalog } from "../../logic/builder-texts.js";
import type { TryItPdfSource, TryItServerChecksSource } from "../try-it-types.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { BUILDER_DRAG_MIME_TYPE, writeDragPayload } from "../../drag-drop/html5-drag-drop.js";
import { paletteIconHtml } from "../builder-shared.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import type { IconSet } from "../../../render/icons/icon-set.js";
import { DATUM_LOCALE_SELECT_TAG } from "../../../render/web-component/locale-select-element.js";
import { adoptRootStyles, rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode, type BuilderModeFormFields, type BuilderOpenModeDetail } from "../builder-modes.js";
import {
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_FORM_PANEL_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  DATUM_BUILDER_TOOLBAR_TAG,
  type DatumBuilderCanvasElement,
  type DatumBuilderFormPanelElement,
  type BuilderOpenPanelDetail,
  type DatumBuilderPropertiesElement,
  type DatumBuilderToolbarElement
} from "../builder-panels.js";
import { DATUM_BUILDER_OUTLINE_TAG, type DatumBuilderOutlineElement } from "../builder-outline.js";
import { DATUM_BUILDER_FORM_FIELDS_TAG, type DatumBuilderFormFieldsElement } from "../builder-form-fields-panel.js";
import type { DatumBuilderChromePanelElement } from "../builder-chrome-panel.js";
import type { DatumBuilderVariablesPanelElement } from "../builder-variables-panel.js";
import type { DatumBuilderTestsPanelElement } from "../builder-tests-panel.js";
import type { BuilderLogicOpenTestDetail, BuilderLogicWriteTestDetail, CanvasScenarioShowing } from "../../form-tests/tests-model.js";
import { CHROME_PANEL_TAG as DATUM_BUILDER_CHROME_PANEL_TAG } from "../chrome-panel-loader.js";
import { VARIABLES_PANEL_TAG as DATUM_BUILDER_VARIABLES_PANEL_TAG } from "../variables-panel-loader.js";
import { TESTS_PANEL_TAG as DATUM_BUILDER_TESTS_PANEL_TAG } from "../tests-panel-loader.js";
import { PHONE_MENU_ICONS } from "../phone-menu.js";
import type { BuilderFeature } from "../builder-features.js";
import type { DatumBuilderPaletteElement } from "../../palette/command-palette.js";
import type { DatumBuilderOverviewElement, OverviewAddDetail, OverviewOpenDetail } from "../../overview/overview-surface.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { BuilderLanguagesGotoDetail, DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { PrintTheme } from "../../../render/print/theme.js";
import type { DatumBuilderLogicElement, LogicOpenDocumentDetail } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel, TranslationsCatalogSource, BuilderFileActions, BuilderFileActionDetail } from "./element-types.js";
import { type BuilderWorkspace, BUILDER_WORKSPACES, DESIGNER_WORKSPACES, isDesignerWorkspace, isWorkspace } from "./workspace-ids.js";
import { wrapperStyles } from "./shell-styles.js";
import { glyphSlot, saveGlyph, fullWindowGlyph } from "./glyphs-and-keys.js";
import { type LazyPanelId, panelLoader, stripItems } from "./strip-panels.js";
import type { PhoneSheet } from "./phone-tier.js";

/**
 * Widths the bar offers, named for the devices they stand for, so "does this form work on a
 * phone" is one click; any other width is a drag of the sheet's edge away (or a host calling
 * `BuilderController.setPreviewWidth` directly), and shows as the Custom entry.
 *
 * The empty value is the sheet's own default width (see --db-sheet-w), not the width of the
 * canvas — a form is a column on a page, and authoring it edge-to-edge would be authoring
 * against a width nobody fills it in at.
 */
export const PREVIEW_WIDTHS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Fit page" },
  { value: "360", label: "Galaxy S24 (360)" },
  { value: "375", label: "iPhone SE (375)" },
  { value: "393", label: "iPhone 16 (393)" },
  { value: "430", label: "iPhone 16 Pro Max (430)" },
  { value: "768", label: "iPad Mini (768)" },
  { value: "834", label: "iPad Air (834)" },
  { value: "1024", label: "iPad Pro (1024)" },
  { value: "1280", label: "Laptop (1280)" },
  { value: "1440", label: "Desktop (1440)" }
];

/** The rail's types, most used first: the ones the form offers, in this order. */
export const RAIL_ORDER: readonly string[] = ["text", "textarea", "number", "date", "select", "radio", "checkboxes", "checkbox", "file", "signature", "fieldset", "panel"];

/** How many types the rail shows before All components. */
export const RAIL_SIZE = 9;

/** What building the shell's DOM reads and sets on the builder element. */
export interface ShellDomHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  translationsSourceValue: (() => TranslationsCatalogSource) | undefined;
  fileActionsValue: BuilderFileActions | undefined;
  toolbarEl: DatumBuilderToolbarElement;
  outlineEl: DatumBuilderOutlineElement;
  fieldsEl: DatumBuilderFormFieldsElement;
  fieldsSource: BuilderModeFormFields | undefined;
  canvasEl: DatumBuilderCanvasElement;
  serverChecksValue: TryItServerChecksSource | undefined;
  tryPdfValue: TryItPdfSource | undefined;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelEl: DatumBuilderChromePanelElement | undefined;
  chromePanelHost: HTMLElement | undefined;
  variablesPanelEl: DatumBuilderVariablesPanelElement | undefined;
  variablesPanelHost: HTMLElement | undefined;
  testsPanelEl: DatumBuilderTestsPanelElement | undefined;
  testsPanelHost: HTMLElement | undefined;
  enteringTry: boolean;
  lazyPanelLoads: Map<LazyPanelId, { host: HTMLElement; promise: Promise<void>; }>;
  domGeneration: number;
  shellListeners: AbortController | undefined;
  viewPanelEl: HTMLElement;
  settingsPanelEl: HTMLElement;
  sourcesSignature: string | undefined;
  hostValuesProblem: string | undefined;
  hostReadsSignature: string | undefined;
  documentsSignature: string | undefined;
  wrapEl: HTMLDivElement;
  documentsEl: HTMLDivElement;
  modeActionsEl: HTMLElement;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  pointedController: BuilderController | undefined;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  drag: { kind: "side" | "props"; startX: number; startW: number } | undefined;
  narrow: boolean;
  medium: boolean;
  yieldedProps: boolean;
  quietPanel: boolean;
  logicEl: DatumBuilderLogicElement | undefined;
  formulaReferenceHrefValue: string | undefined;
  textLocaleValue: string | undefined;
  textCatalogValue: BuilderTextCatalog | undefined;
  readonly words: BuilderWords;
  logicLoading: boolean;
  paletteEl: DatumBuilderPaletteElement | undefined;
  overviewEl: DatumBuilderOverviewElement | undefined;
  overviewLoading: boolean;
  dataEl: DatumBuilderDataElement | undefined;
  dataLoading: boolean;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  languagesLoading: boolean;
  printEl: DatumBuilderPrintElement | undefined;
  printLoading: boolean;
  printThemeValue: PrintTheme | undefined;
  phone: boolean;
  phoneTouched: boolean;
  menuOpen: boolean;
  moreOpen: boolean;
  resultsOpen: boolean;
  readonly surfaceSheets: Set<Element>;
  sheetKind: PhoneSheet | undefined;
  hostSlotHomes: Array<{ part: HTMLElement; marker: Comment }>;
  triedAnswers(): Record<string, unknown>;
  setMode(id: string): boolean;
  selectDocument(modeId: string, documentId: string): boolean;
  addFromOverview(mode: BuilderMode, anchor: HTMLElement | undefined, kind?: string): Promise<void>;
  workspaceLabel(id: BuilderWorkspace): string;
  featureEnabled(feature: BuilderFeature): boolean;
  panelOff(id: string | undefined): boolean;
  syncStripItems(): void;
  syncFeatureParts(): void;
  setWorkspace(id: BuilderWorkspace): boolean;
  openLanguagesFor(focus: BuilderLanguagesGotoDetail): void;
  leaveLanguagesFor(then: () => void): void;
  syncLogic(): void;
  openPalette(): Promise<void>;
  backToOverview(): void;
  pdfTryMode(): BuilderMode | undefined;
  definitionPdf(): PdfConfiguration | undefined;
  syncOverview(): void;
  syncData(): void;
  syncLanguages(): void;
  syncPrint(): void;
  opensAsJourney(): boolean;
  applyShellTexts(): void;
  applyFormulaFunctions(): void;
  applyWorkspace(): void;
  fullWindow: boolean;
  panelBeforeTrying: DatumBuilderPanel | undefined;
  iconSet(): IconSet;
  readonly surfaceHistoryStep: (controller: BuilderController, direction: "undo" | "redo") => void;
  translationsSource: (() => TranslationsCatalogSource) | undefined;
  fileActions: BuilderFileActions | undefined;
  syncEmbedBudget(): void;
  hostStripItems(): HTMLElement[];
  syncHostSeparator(): void;
  suppliedFileActions(): Record<BuilderFileActionDetail["action"], boolean>;
  fileSave(): void;
  wireFileActions(): void;
  onChange(event: Event): void;
  onClick(event: Event): void;
  onKeyDown(event: KeyboardEvent): void;
  onFocusOut(event: FocusEvent): void;
  switchPanel(panel: DatumBuilderPanel | undefined): void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  dismissAutoPalette(): void;
  showScenarioOnCanvas(showing: CanvasScenarioShowing | undefined): void;
  testsPanelRecording(): boolean;
  wireTestsPanelHost(): void;
  withTestsPanel(call: (panel: { openEntry?(id: string): void; writeTestFor?(ruleId: string): void }) => void): Promise<void>;
  followJourneyChange(detail: { reason?: string; renamed?: { journeyId?: unknown; from?: unknown; to?: unknown } | undefined } | undefined): void;
  lazyPanelHost(id: LazyPanelId): HTMLElement | undefined;
  ensureLazyPanel(id: LazyPanelId): Promise<void>;
  adoptLazyPanelSafely(id: LazyPanelId, host: HTMLElement, hadFocus: boolean): void;
  readonly lazyPanelNotes: Map<LazyPanelId, HTMLElement>;
  syncInspector(): void;
  openInspector(): void;
  syncMenuHostSection(): void;
  syncPhone(): void;
  disposeSheetGestures(): void;
  closeSheet(): void;
  followBarLocale(locale: string | undefined, controller?: BuilderController): void;
  setResults(open: boolean): void;
  savePanels(): void;
  renderDocuments(): void;
  applyPanelControllers(): void;
  chromeItemHidden(): boolean;
  applyLayout(): void;
  applyTheme(): void;
  readonly onMouseMove: (event: MouseEvent) => void;
  readonly onMouseUp: () => void;
}

/**
 * The component rail (the left rail): up to {@link RAIL_SIZE} of the
 * types the form offers, in {@link RAIL_ORDER}, then All components. Form on the form only;
 * a PDF layout or a journey has its own palette.
 */
export function renderAddRail(shell: ShellDomHost): void {
  const rail = shell.rootNode?.querySelector<HTMLElement>("[data-add-rail]");
  if (!rail) {
    return;
  }
  const show = shell.workspaceValue === "form" && shell.activeMode.id === PRIMARY_BUILDER_MODE;
  rail.hidden = !show;
  if (!show) {
    return;
  }
  const types = shell.activeMode.controller.componentTypes();
  // All components opens the palette panel: without that panel (`hidden-panels`) there is nothing to open.
  const allComponents = !shell.panelOff("components");
  const picked = RAIL_ORDER.map((type) => types.find((entry) => entry.type === type)).filter(
    (entry): entry is NonNullable<typeof entry> => entry !== undefined
  );
  const shown = (picked.length > 0 ? picked : types).slice(0, RAIL_SIZE);
  const icons = shell.iconSet();
  const markup =
    shown
      .map(
        (entry, rank) =>
          `<button type="button" class="strip-btn rail-btn" data-rail-add="${escapeHtml(entry.type)}" data-rail-rank="${rank}" draggable="true" aria-label="${escapeHtml(shell.words.text("shell.rail.add", { type: entry.label }))}" data-tip="${escapeHtml(shell.words.text("shell.rail.addTitle", { type: entry.label }))}" data-tip-side="end" tabindex="-1">${paletteIconHtml(entry, icons)}</button>`
      )
      .join("") +
    (!allComponents
      ? ""
      : `<button type="button" class="strip-btn rail-btn rail-more" data-rail-more aria-label="${escapeHtml(shell.words.text("shell.rail.all"))}" data-tip="${escapeHtml(shell.words.text("shell.rail.all"))}" data-tip-side="end" aria-pressed="${shell.activePanel === "components"}" tabindex="-1"><span class="glyph"><svg class="rail-more-dots" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="19" cy="12" r="1.8"></circle></svg><svg class="rail-more-plus" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"></path></svg></span><span class="strip-label" aria-hidden="true">${escapeHtml(shell.words.text("shell.rail.allShort"))}</span></button>`);
  if (rail.dataset.markup !== markup) {
    rail.innerHTML = markup;
    rail.dataset.markup = markup;
  }
  // One Tab stop: the button last used, else the first.
  const buttons = [...rail.querySelectorAll<HTMLElement>("button")];
  if (!buttons.some((button) => button.tabIndex === 0)) {
    buttons[0]?.setAttribute("tabindex", "0");
  }
}

/** A rail button's click: the type added after the selection (or at the end), or the palette. */
export function onRailClick(shell: ShellDomHost, event: Event): void {
  const button = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-rail-add], [data-rail-more]");
  if (!button) {
    return;
  }
  roveRail(shell, button);
  if (button.dataset.railMore !== undefined) {
    // A toggle, as the strip's items are: a second press puts the palette away.
    shell.switchPanel(shell.activePanel === "components" ? undefined : "components");
    return;
  }
  const controller = shell.activeMode.controller;
  const selected = controller.selectedComponentId();
  controller.requestAddAfter(button.dataset.railAdd!, selected !== undefined && selected !== controller.rootId() ? selected : undefined);
}

/**
 * A rail button dragged: the same drag the palette's rows start, so a type can be dropped where
 * it belongs instead of added after the selection. The rail shows the palette's glyphs, and an
 * author who has dragged from the palette expects the rail to drag too.
 */
export function onRailDragStart(shell: ShellDomHost, event: DragEvent): void {
  const button = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-rail-add]");
  const type = button?.dataset.railAdd;
  const dt = event.dataTransfer;
  if (!button || !type || !dt) {
    return;
  }
  writeDragPayload(dt, shell.activeMode.controller.dragPayloadForType(type));
  if (typeof dt.setDragImage === "function") {
    dt.setDragImage(button, 12, 12);
  }
}

export function onRailKey(shell: ShellDomHost, event: KeyboardEvent): void {
  const rail = event.currentTarget as HTMLElement;
  const buttons = [...rail.querySelectorAll<HTMLElement>("button")].filter((button) => getComputedStyle(button).display !== "none");
  const at = buttons.indexOf(event.target as HTMLElement);
  const next =
    event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : undefined;
  if (next === undefined || at < 0) {
    return;
  }
  event.preventDefault();
  const target = buttons[(next + buttons.length) % buttons.length]!;
  roveRail(shell, target);
  target.focus();
}

export function roveRail(shell: ShellDomHost, stop: HTMLElement): void {
  for (const button of shell.rootNode.querySelectorAll<HTMLElement>("[data-add-rail] button")) {
    button.setAttribute("tabindex", button === stop ? "0" : "-1");
  }
}

/** The host's own panels in the side column, each naming the strip item that opens it. */
export function hostPanels(shell: ShellDomHost): HTMLElement[] {
  const slot = shell.rootNode?.querySelector<HTMLSlotElement>('slot[name="panel"]');
  // Flattened: a wrapper that forwards its own panel slot (datum-form-builder) hands on a slot, not the panels.
  return (slot?.assignedElements({ flatten: true }) ?? []).filter((el): el is HTMLElement => el instanceof HTMLElement);
}

/**
 * The host's own strip items, in the order it slotted them: what is assigned to the strip's
 * slot naming a panel in `data-panel`. They come after the shell's own, in the keyboard's
 * walk and in the selected state, as they do on screen.
 */
/** Marks the host's strip items against the open panel, as {@link setPanel} marks the shell's. */
export function markHostStripItems(shell: ShellDomHost): void {
  for (const item of shell.hostStripItems()) {
    item.setAttribute("aria-selected", String(item.dataset.panel === shell.activePanel));
  }
}

export function hostStripItems(shell: ShellDomHost): HTMLElement[] {
  const slot = shell.rootNode?.querySelector<HTMLSlotElement>('[data-strip] slot[name="strip"]');
  return (slot?.assignedElements({ flatten: true }) ?? []).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.dataset.panel !== undefined
  );
}

export function buildDom(shell: ShellDomHost): void {
  shell.domGeneration += 1;
  const icons = shell.iconSet();
  // Fresh markup has no phone parts up yet: the width observer applies the tier to it.
  shell.phone = false;
  shell.phoneTouched = false;
  shell.menuOpen = false;
  shell.moreOpen = false;
  shell.resultsOpen = false;
  shell.sheetKind = undefined;
  shell.disposeSheetGestures();
  shell.hostSlotHomes = [];
  shell.surfaceSheets.clear();
  // Adopted sheets, not <style> elements, so the shell draws under a style-src without 'unsafe-inline'.
  // The shell's rules first and the icon set's after them, as the two elements stood.
  const shellStyles = rootStyleMarkup(shell.rootNode, "shell", wrapperStyles());
  const iconStyles = adoptRootStyles(shell.rootNode, "icons", icons.css) ? "" : `<style data-icon-css>${icons.css ?? ""}</style>`;
  shell.rootNode.innerHTML = `
      ${shellStyles}
      ${iconStyles}
      <div class="wrap" part="wrap" data-shell="wrap">
        <div class="bar" part="bar" data-shell="bar">
          <div class="bar-lead" data-bar-lead>
          <!-- A phone's top row: Menu opens the drawer; in a designer the back title returns to its overview. -->
          <button type="button" class="menu-open" data-menu-open aria-haspopup="dialog" aria-expanded="false" aria-controls="menu-drawer"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"></path></svg><span class="menu-open-label" data-menu-open-label>Form</span><span class="menu-open-count" data-menu-open-count aria-hidden="true" hidden></span></button>
          <button type="button" class="document-back" data-document-back hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M15 18l-6-6 6-6"></path></svg><span class="document-back-text"><span class="document-back-name" data-document-back-name></span> <span class="document-back-kind" data-document-back-kind></span></span><span class="sr-only" data-document-back-place></span></button>
          <div class="bar-start" part="bar-start">
            <slot name="toolbar-start"></slot>
            <span class="bar-sep" data-host-sep hidden></span>
            <span class="bar-history" data-bar-history>
            <button type="button" class="bar-btn" data-undo aria-label="Undo" data-tip="Undo (Cmd/Ctrl+Z)" data-t-attr="aria-label:shell.bar.undo;data-tip:shell.bar.undo.tip" disabled>${glyphSlot(icons, "undo")}</button>
            <button type="button" class="bar-btn" data-redo aria-label="Redo" data-tip="Redo (Cmd/Ctrl+Shift+Z)" data-t-attr="aria-label:shell.bar.redo;data-tip:shell.bar.redo.tip" disabled>${glyphSlot(icons, "redo")}</button>
            </span>
            <!-- The command palette: every command, filtered as you type. -->
            <button type="button" class="bar-btn" data-palette-open aria-label="Search commands" data-tip="Search commands (Cmd/Ctrl+K)" data-t-attr="aria-label:shell.bar.search;data-tip:shell.bar.search.tip"
              aria-keyshortcuts="Control+K Meta+K"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"></circle><path d="M20 20l-4.2-4.2"></path></svg></button>
          </div>
          <!-- The workspaces: tabs on a wide bar, a menu on a narrow one (container query). -->
          <nav class="workspaces" part="workspaces" data-workspaces-nav aria-label="Workspace" data-t-attr="aria-label:shell.bar.workspace">
            <div class="workspace-tabs" role="tablist" aria-label="Workspace" data-t-attr="aria-label:shell.bar.workspace">${BUILDER_WORKSPACES.map(
              (id) => `<button type="button" class="workspace-tab" role="tab" data-workspace-tab="${id}" aria-selected="${id === "form"}" tabindex="${id === "form" ? 0 : -1}"><span data-t="shell.workspace.${id}">${escapeHtml(shell.workspaceLabel(id))}</span></button>`
            ).join("")}</div>
            <select class="workspace-menu" data-workspace-menu aria-label="Workspace" data-t-attr="aria-label:shell.bar.workspace">${BUILDER_WORKSPACES.map(
              (id) => `<option value="${id}" data-t="shell.workspace.${id}">${escapeHtml(shell.workspaceLabel(id))}</option>`
            ).join("")}</select>
          </nav>
          </div>
          <!-- The document on the page, by name and kind (its language is in Settings). -->
          <div class="bar-centre" data-bar-centre>
            <div class="documents" part="documents" data-documents hidden>
              <!-- In a journey's or a PDF layout's designer: the way back to the workspace's overview, leading the document's pill. -->
              <button type="button" class="bar-btn bar-back" data-overview-back hidden></button>
              <span class="bar-sep" data-overview-back-sep hidden></span>
              <div class="document-picker" data-document-picker-wrap></div>
              <div class="menu document-menu" role="menu" data-document-menu-popover hidden></div>
            </div>
          </div>
          <div class="bar-end" part="bar-end">
            <div class="bar-group mode-actions" data-mode-actions></div>
            <!-- Full window: the builder over the whole page it is embedded in. -->
            <button type="button" class="bar-btn tool-toggle" data-full-window aria-pressed="false" aria-label="Full window" data-tip="Full window">${fullWindowGlyph(false)}</button>
            <slot name="canvas-actions"></slot>
            <slot name="toolbar"></slot>
            <!-- Whether the form is unsaved: the shell's own, from saveState; the history slot below stays the host's. -->
            <span class="save-cue" data-save-cue hidden title="Changes not saved"><span class="save-cue-dot" aria-hidden="true"></span><span class="save-cue-text" data-save-cue-text>Changes not saved</span></span>
            <!-- A host's named places on the bar: each drawn only when filled. -->
            <slot name="history"></slot>
            <slot name="comments"></slot>
            <slot name="publish"></slot>
            <slot name="account"></slot>
            <!--
              The file menu, last on the bar: New, Open, Download and the host's Save,
              each there only when the host supplies it (fileActions). A message about a file
              shows beside it, outside the menu, so it stays in view once the menu is put away.
            -->
            <span class="file-actions" data-file-actions hidden>
              <span class="file-error" role="alert" data-file-error hidden><span class="file-error-message" data-file-error-message></span><button
                type="button" class="bar-btn file-error-dismiss" data-file-error-dismiss data-t="shell.file.dismiss">Dismiss</button></span>
              <button type="button" class="bar-btn file-menu-toggle" data-file-menu aria-haspopup="menu" aria-expanded="false" aria-controls="file-menu" aria-label="Menu" data-tip="Menu" data-t-attr="aria-label:shell.file.menu;data-tip:shell.file.menu"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="12" cy="5" r="1.9"></circle><circle cx="12" cy="12" r="1.9"></circle><circle cx="12" cy="19" r="1.9"></circle></svg></button>
              <span class="menu file-menu" id="file-menu" role="menu" aria-label="Menu" data-t-attr="aria-label:shell.file.menu" data-file-menu-list hidden>
                <button type="button" class="menu-item file-item" role="menuitem" tabindex="-1" data-file-save hidden><span class="glyph">${saveGlyph()}</span><span class="file-item-label">Save</span><kbd class="file-item-key" data-file-save-key></kbd></button>
                <span class="file-sep" role="separator" data-file-save-sep hidden></span>
                <button type="button" class="menu-item file-item" role="menuitem" tabindex="-1" data-file-new hidden><span class="glyph">${glyphSlot(icons, "new-form")}</span><span class="file-item-label" data-t="shell.file.new">New form</span></button>
                <button type="button" class="menu-item file-item" role="menuitem" tabindex="-1" data-file-open hidden><span class="glyph">${glyphSlot(icons, "open-form")}</span><span class="file-item-label" data-t="shell.file.open">Open form file…</span></button>
                <button type="button" class="menu-item file-item" role="menuitem" tabindex="-1" data-file-download hidden><span class="glyph">${glyphSlot(icons, "download-form")}</span><span class="file-item-label" data-t="shell.file.download">Download form</span></button>
                <!-- Dark mode: the shell's own colour scheme, at the menu's foot, naming the scheme it would switch to (a moon for dark, a sun for light); a rule above it only when a file item sits above. -->
                <span class="file-sep" role="separator" data-file-scheme-sep hidden></span>
                <button type="button" class="menu-item file-item" role="menuitem" tabindex="-1" data-file-scheme hidden><span class="glyph" data-file-scheme-moon><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"></path></svg></span><span class="glyph" data-file-scheme-sun hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4"></path><circle cx="12" cy="12" r="4.5"></circle></svg></span><span class="file-item-label" data-file-scheme-label>Dark mode</span></button>
              </span>
            </span>
          </div>
        </div>
        <div class="body">
          <div class="rails" data-rails>
          <!-- The component rail: the most used types, a click adding one after the
               selection, and All components for the palette. Form, on the form, only. -->
          <div class="add-rail" role="toolbar" aria-orientation="vertical" aria-label="Add a component" data-t-attr="aria-label:shell.rail.label" data-add-rail hidden></div>
          <div class="strip" data-strip-card>
            <div class="strip-tabs" role="tablist" aria-orientation="vertical" aria-label="Panels" data-t-attr="aria-label:shell.strip.panels" data-strip>
            ${stripItems(icons, shell.words)}
            <!-- The host's own strip items: launchers for what the page wires around the
                 builder, sized here and styled by the host, like its bar slots. -->
            <slot name="strip"></slot>
            </div>
          </div>
          <!-- A phone's bottom bar: Try it, Try it's results, and More for the items past four. -->
          <button type="button" class="bottom-btn" data-bottom-try aria-pressed="false" hidden><span class="glyph"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="${PHONE_MENU_ICONS.try}"></path></svg></span><span class="strip-label" data-t="shell.bottom.try">Try it</span></button>
          <button type="button" class="bottom-btn" data-bottom-results aria-haspopup="dialog" aria-expanded="false" hidden><span class="glyph"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 11l3 3 8-8M20 12v7a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1h11"></path></svg></span><span class="strip-label" data-t="shell.bottom.results">Results</span></button>
          <button type="button" class="bottom-btn" data-bottom-more aria-haspopup="dialog" aria-expanded="false" hidden><span class="glyph"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.9"></circle><circle cx="12" cy="12" r="1.9"></circle><circle cx="19" cy="12" r="1.9"></circle></svg></span><span class="strip-label" data-t="shell.bottom.more">More</span></button>
          </div>
          <div class="side" id="side" role="tabpanel" data-side tabindex="-1">
            <${DATUM_BUILDER_TOOLBAR_TAG} class="slot toolbar" data-floating></${DATUM_BUILDER_TOOLBAR_TAG}>
            <${DATUM_BUILDER_OUTLINE_TAG} class="slot outline" data-floating hidden></${DATUM_BUILDER_OUTLINE_TAG}>
            <${DATUM_BUILDER_FORM_FIELDS_TAG} class="slot fields" data-floating hidden></${DATUM_BUILDER_FORM_FIELDS_TAG}>
            <${DATUM_BUILDER_FORM_PANEL_TAG} class="slot form-settings" data-floating hidden></${DATUM_BUILDER_FORM_PANEL_TAG}>
            <${DATUM_BUILDER_CHROME_PANEL_TAG} class="slot chrome-settings" data-floating hidden></${DATUM_BUILDER_CHROME_PANEL_TAG}>
            <${DATUM_BUILDER_VARIABLES_PANEL_TAG} class="slot variables" data-floating hidden></${DATUM_BUILDER_VARIABLES_PANEL_TAG}>
            <${DATUM_BUILDER_TESTS_PANEL_TAG} class="slot tests" data-floating hidden></${DATUM_BUILDER_TESTS_PANEL_TAG}>
            <!-- A host's own panels, each named by the data-panel its strip item carries. -->
            <slot name="panel"></slot>
            <div class="slot view-panel" data-view-panel data-floating hidden>
              <div class="panel card-stack">
                <div class="card"><h2 class="card-title" data-t="view.title">View</h2></div>
                <div class="card view-group">
                <label class="view-row" data-width-field>
                  <span class="view-label" data-t="view.width.label">Preview width</span>
                  <select data-preview-width aria-label="Preview width" data-t-attr="aria-label:view.width.label">${PREVIEW_WIDTHS.map(
                    (option) => `<option value="${option.value}"${option.value === "" ? ' data-t="view.width.fit"' : ""}>${escapeHtml(option.label)}</option>`
                  ).join("")}<option value="custom" hidden data-t="view.width.custom">Custom</option></select>
                  <span class="view-note" data-width-readout hidden></span>
                </label>
                <label class="view-row" data-binding-field hidden>
                  <span class="view-label" data-t="view.theme.label">Design system</span>
                  <select data-binding aria-label="Design system" data-t-attr="aria-label:view.theme.label"></select>
                </label>
                </div>
                <!-- What a rule hides, drawn on the canvas or left out (shown unless turned off). -->
                <div class="card view-group" data-show-hidden-field>
                  <label class="view-check"><input type="checkbox" data-show-hidden checked aria-describedby="show-hidden-note"> <span data-t="view.showHidden.label">Show components a rule hides</span></label>
                  <p class="view-note" id="show-hidden-note" data-t="view.showHidden.note">Drawn faded while their rule hides them, so you can reach and edit them. Try it shows the form as a person sees it.</p>
                </div>
                <!-- The host's chrome, for the preview only: what the page showing the form sets. -->
                <div class="card view-group" role="group" aria-labelledby="preview-chrome-title" data-preview-chrome>
                  <h3 class="card-heading" id="preview-chrome-title" data-t="view.chrome.legend">Form chrome</h3>
                  <p class="view-note" id="preview-chrome-note" data-t="view.chrome.note">As the page showing the form sets it. For the preview only: the form keeps its own settings.</p>
                  <label class="view-row">
                    <span class="view-label" data-t="view.chrome.frame">The page's frame</span>
                    <select data-preview-chrome-frame aria-describedby="preview-chrome-note"></select>
                  </label>
                  <label class="view-check"><input type="checkbox" data-preview-chrome-fixed> <span data-t="view.chrome.fixed">The page fixes its frame</span></label>
                  <label class="view-check"><input type="checkbox" data-preview-chrome-parts checked> <span data-t="view.chrome.parts">Show the form's header and footer</span></label>
                  <label class="view-check"><input type="checkbox" data-preview-chrome-switcher checked> <span data-t="view.chrome.switcher">Show the form's language switcher</span></label>
                </div>
              </div>
            </div>
            <div class="slot view-panel settings-panel" data-settings-panel data-floating hidden>
              <div class="panel card-stack">
                <div class="card"><h2 class="card-title" data-t="settings.title">Settings</h2></div>
                <!-- The language the form is shown in while you build. -->
                <section class="card settings-section" aria-labelledby="settings-language-title" data-settings-language>
                  <h3 class="card-heading" id="settings-language-title" data-t="settings.language.title">Language</h3>
                  <p class="view-note" data-settings-language-note data-t="settings.language.note">The language the canvas shows the form in. The form's languages and translations are in Languages.</p>
                  <${DATUM_LOCALE_SELECT_TAG} data-locale-select show-label label="Show the form in" data-t-attr="label:settings.language.select"></${DATUM_LOCALE_SELECT_TAG}>
                  <p class="view-note" data-settings-language-none hidden data-t="settings.language.none">The form is in one language. Add others in Languages.</p>
                </section>
                <!-- What Submit does in Try it: a stand-in for the page's server, for this session. -->
                <section class="card settings-section" aria-labelledby="settings-submit-title" data-settings-submit>
                  <h3 class="card-heading" id="settings-submit-title" data-t="settings.submit.title">Submitting in Try it</h3>
                  <p class="view-note" data-t="settings.submit.hint">These values are what Try it uses, in Form, Logic, Journeys and PDF.</p>
                  <p class="view-note" data-t="settings.submit.note">What Submit does while you try the form: a stand-in for the page's server. The form keeps none of it.</p>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.submit.outcome.label">What the server does</span>
                    <select data-try-setting="outcome">
                      <option value="accept" data-t="settings.submit.outcome.accept">Accepts the form</option>
                      <option value="refuse" data-t="settings.submit.outcome.refuse">Refuses the form</option>
                      <option value="fail" data-t="settings.submit.outcome.fail">Cannot be reached</option>
                    </select>
                  </label>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.submit.delay.label">How long it takes (milliseconds)</span>
                    <input type="number" min="0" max="10000" step="100" inputmode="numeric" data-try-setting="delayMs" aria-describedby="settings-submit-delay-note">
                    <span class="view-note" id="settings-submit-delay-note" data-t="settings.submit.delay.note">From 0 to 10000.</span>
                  </label>
                  <fieldset class="view-set" data-try-placement="statusPlacement">
                    <legend class="view-label" data-t="settings.submit.status.legend">Where "Submitting…" shows</legend>
                    <label class="view-check"><input type="checkbox" value="top"> <span data-t="settings.placement.top">Top</span></label>
                    <label class="view-check"><input type="checkbox" value="bottom"> <span data-t="settings.placement.bottom">Bottom</span></label>
                  </fieldset>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.submit.statusText.label">Status text</span>
                    <input type="text" data-try-setting="statusText" placeholder="Submitting…" data-t-attr="placeholder:settings.submit.statusText.placeholder" aria-describedby="settings-submit-status-note">
                    <span class="view-note" id="settings-submit-status-note" data-t="settings.submit.statusText.note">Blank uses the form's own wording.</span>
                  </label>
                  <fieldset class="view-set">
                    <legend class="view-label" data-t="settings.receipt.legend">The receipt, when the server accepts</legend>
                    <label class="view-row">
                      <span class="view-label" data-t="settings.receipt.kind">Kind</span>
                      <select data-try-setting="receipt.kind">
                        <option value="success" data-t="settings.receipt.kind.success">Success</option>
                        <option value="info" data-t="settings.receipt.kind.info">Information</option>
                      </select>
                    </label>
                    <label class="view-row"><span class="view-label" data-t="settings.receipt.title">Title</span><input type="text" data-try-setting="receipt.title"></label>
                    <label class="view-row"><span class="view-label" data-t="settings.receipt.message">Message</span><input type="text" data-try-setting="receipt.message"></label>
                    <label class="view-row"><span class="view-label" data-t="settings.receipt.detailLabel">Reference label</span><input type="text" data-try-setting="receipt.detailLabel"></label>
                    <label class="view-row">
                      <span class="view-label" data-t="settings.receipt.reference">Reference</span>
                      <input type="text" data-try-setting="receipt.referencePattern" aria-describedby="settings-submit-reference-note">
                      <span class="view-note" id="settings-submit-reference-note" data-t="settings.receipt.reference.note">{n} becomes six random digits. Blank, the receipt shows no reference.</span>
                    </label>
                    <fieldset class="view-set" data-try-placement="receipt.placement">
                      <legend class="view-label" data-t="settings.receipt.placement">Where the receipt shows</legend>
                      <label class="view-check"><input type="checkbox" value="top"> <span data-t="settings.placement.top">Top</span></label>
                      <label class="view-check"><input type="checkbox" value="bottom"> <span data-t="settings.placement.bottom">Bottom</span></label>
                    </fieldset>
                  </fieldset>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.refusal.label">Refusal message</span>
                    <input type="text" data-try-setting="refusalMessage">
                  </label>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.afterAccept.label">After the server accepts</span>
                    <select data-try-setting="afterAccept">
                      <option value="editable" data-t="settings.afterAccept.editable">Keep the answers editable</option>
                      <option value="readonly" data-t="settings.afterAccept.readonly">Show the answers read only</option>
                    </select>
                  </label>
                </section>
                <!-- Host values: what the rules read under host., for this session; preview state the form never keeps. -->
                <section class="card settings-section" aria-labelledby="settings-host-title" data-settings-host>
                  <h3 class="card-heading" id="settings-host-title" data-t="settings.host.title">Host values</h3>
                  <p class="view-note" data-t="settings.host.note">What the page gives the form under host., for example host.role. Give some here to try a rule that reads them; the form and the page keep none of it.</p>
                  <p class="view-note" data-settings-host-reads data-t="settings.host.reads" hidden>A rule or calculation in this form reads host values.</p>
                  <label class="view-row">
                    <span class="view-label" data-t="settings.host.label">Host values (a JSON object)</span>
                    <textarea data-host-values rows="4" spellcheck="false" autocomplete="off" placeholder='{ "role": "admin" }' data-t-attr="placeholder:settings.host.placeholder" aria-describedby="settings-host-problem"></textarea>
                  </label>
                  <p class="source-error" id="settings-host-problem" role="alert" data-host-problem hidden></p>
                </section>
                <!-- Simulated data sources: lists to try the form with, for this session. -->
                <section class="card settings-section" aria-labelledby="settings-sources-title">
                  <h3 class="card-heading" id="settings-sources-title" data-t="settings.sources.title">Data sources</h3>
                  <p class="view-note" data-t="settings.sources.note">The lists the form's choices come from. Give one a list of your own to try the form with it; the form and the page keep theirs.</p>
                  <div data-settings-sources></div>
                </section>
              </div>
            </div>
          </div>
          <div class="resizer" data-resizer="side"></div>
          <${DATUM_BUILDER_CANVAS_TAG} class="slot canvas"></${DATUM_BUILDER_CANVAS_TAG}>
          <!-- Logic's surface, in the canvas's place while Logic is on; its chunk loads then. -->
          <div class="logic-host" data-logic-host hidden></div>
          <!-- Data's surface, likewise. -->
          <div class="logic-host" data-data-host hidden></div>
          <div class="logic-host" data-languages-host hidden></div>
          <div class="logic-host" data-print-host hidden></div>
          <!-- The Journeys and PDF overviews, while that workspace has no document open. -->
          <div class="logic-host" data-overview-host hidden></div>
          <div class="resizer" data-resizer="props"></div>
          <${DATUM_BUILDER_PROPERTIES_TAG} class="slot props" data-floating></${DATUM_BUILDER_PROPERTIES_TAG}>
        </div>
        <!-- A phone's overlays: the scrim, the sheets' handle row, More, and the menu drawer. -->
        <div class="db-scrim" data-scrim aria-hidden="true"></div>
        <div class="sheet-head" data-sheet-head hidden>
          <button type="button" class="sheet-grab" data-sheet-grab aria-expanded="false" aria-label="Drag to close or tap to expand" data-t-attr="aria-label:shell.sheet.grab"></button>
          <button type="button" class="sheet-close" data-sheet-close aria-label="Close" data-t-attr="aria-label:shell.sheet.close"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
        </div>
        <section class="more-sheet" role="dialog" aria-modal="true" aria-labelledby="more-title" data-more-sheet hidden>
          <div class="more-head"><h2 id="more-title" tabindex="-1" data-more-title data-t="shell.more.title">More panels</h2><button type="button" class="sheet-close" data-more-close aria-label="Close" data-t-attr="aria-label:shell.sheet.close"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>
          <div class="more-list" data-more-list></div>
        </section>
        <div class="menu-drawer" id="menu-drawer" role="dialog" aria-modal="true" aria-labelledby="menu-title" data-menu-drawer hidden>
          <div class="menu-head">
            <div class="menu-head-text"><div class="menu-title" id="menu-title" tabindex="-1" data-menu-title></div><div class="menu-state" data-menu-state></div></div>
            <button type="button" class="menu-close" data-menu-close aria-label="Close menu" data-t-attr="aria-label:shell.menu.close"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
          </div>
          <div class="menu-body">
            <div data-menu-sections></div>
            <section class="menu-section" aria-labelledby="menu-heading-host" data-menu-host-section hidden>
              <h2 class="menu-heading" id="menu-heading-host" data-t="shell.menu.host">From the page</h2>
              <div class="menu-host" data-menu-host></div>
            </section>
          </div>
        </div>
      </div>
      <dialog class="db-confirm" role="alertdialog" aria-labelledby="file-confirm-title"
        aria-describedby="file-confirm-message" data-file-confirm>
        <h4 id="file-confirm-title" data-file-confirm-title></h4>
        <p id="file-confirm-message" data-file-confirm-message></p>
        <div class="db-confirm-actions">
          <button type="button" class="btn" data-file-confirm-cancel autofocus data-t="shell.file.cancel">Cancel</button>
          <button type="button" class="btn danger" data-file-confirm-ok></button>
        </div>
      </dialog>
      <input type="file" accept="application/json,.json" hidden data-file-input aria-label="Form file" data-t-attr="aria-label:shell.file.input" />`;

  // Found by its data hook, not its class: the class is styling and the studio look renames it.
  shell.wrapEl = shell.rootNode.querySelector("[data-shell=wrap]") as HTMLDivElement;
  shell.toolbarEl = shell.rootNode.querySelector(".toolbar") as DatumBuilderToolbarElement;
  shell.outlineEl = shell.rootNode.querySelector(".outline") as DatumBuilderOutlineElement;
  shell.fieldsEl = shell.rootNode.querySelector(".fields") as DatumBuilderFormFieldsElement;
  shell.canvasEl = shell.rootNode.querySelector(".canvas") as DatumBuilderCanvasElement;
  // What a host lent Try it before the shell drew.
  shell.canvasEl.serverChecks = shell.serverChecksValue;
  shell.canvasEl.tryPdf = shell.tryPdfValue;
  // Submit in Try it follows the form's Submitting in Try it settings, whichever tree is on the canvas.
  shell.canvasEl.trySettingsController = shell.ctrl;
  shell.canvasEl.printTheme = shell.printThemeValue;
  // Try it's Preview PDF goes through the PDF mode from every workspace; a page with
  // none falls back to the canvas's renderer, which picks by the answers from a host mode's catalog.
  shell.canvasEl.tryPdfMode = () => shell.pdfTryMode();
  // Try it asks, when it would call the form unsubmittable, whether the form opens as a journey: a journey's
  // last page draws its own Submit, so the root tree having no Submit button is no fault then.
  shell.canvasEl.addEventListener("builder-query-opens-as-journey", (event) => {
    (event as CustomEvent<{ journey: boolean }>).detail.journey = shell.opensAsJourney();
  });
  shell.canvasEl.pdfConfigurationSource = () => (shell.pdfTryMode() || shell.modeMap.has(DESIGNER_WORKSPACES.pdf) ? undefined : shell.definitionPdf());
  const addRail = shell.rootNode.querySelector<HTMLElement>("[data-add-rail]");
  addRail?.addEventListener("click", (event) => onRailClick(shell, event));
  addRail?.addEventListener("keydown", (event) => onRailKey(shell, event as KeyboardEvent));
  addRail?.addEventListener("dragstart", (event) => onRailDragStart(shell, event as DragEvent));
  shell.propertiesEl = shell.rootNode.querySelector(".props") as DatumBuilderPropertiesElement;
  shell.formSettingsEl = shell.rootNode.querySelector(".form-settings") as DatumBuilderFormPanelElement;
  shell.syncEmbedBudget();
  shell.propertiesEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
  shell.formSettingsEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
  // The Header & footer and Variables panels: the bare elements until their chunk is
  // asked for by opening them; a chunk already on the page (an earlier open, any shell) wires
  // them now, so only the first open on a page waits.
  shell.chromePanelHost = shell.rootNode.querySelector<HTMLElement>(".chrome-settings") ?? undefined;
  shell.variablesPanelHost = shell.rootNode.querySelector<HTMLElement>(".variables") ?? undefined;
  shell.testsPanelHost = shell.rootNode.querySelector<HTMLElement>(".slot.tests") ?? undefined;
  shell.wireTestsPanelHost();
  shell.chromePanelEl = undefined;
  shell.variablesPanelEl = undefined;
  shell.testsPanelEl = undefined;
  shell.lazyPanelLoads.clear();
  // The workspace surfaces and the palette lived in the markup just replaced: drop them and
  // let the next visit load them into the new hosts (never carry the old elements over).
  shell.logicEl = undefined;
  shell.dataEl = undefined;
  shell.languagesEl = undefined;
  shell.printEl = undefined;
  shell.overviewEl = undefined;
  shell.paletteEl = undefined;
  shell.logicLoading = false;
  shell.dataLoading = false;
  shell.languagesLoading = false;
  shell.printLoading = false;
  shell.overviewLoading = false;
  shell.lazyPanelNotes.clear();
  for (const id of ["chrome", "variables", "tests"] as const) {
    const host = shell.lazyPanelHost(id);
    if (host && !shell.panelOff(id) && panelLoader(id)?.loaded()) {
      shell.adoptLazyPanelSafely(id, host, false);
    }
  }
  shell.applyFormulaFunctions();
  shell.viewPanelEl = shell.rootNode.querySelector("[data-view-panel]") as HTMLElement;
  shell.settingsPanelEl = shell.rootNode.querySelector("[data-settings-panel]") as HTMLElement;
  shell.sourcesSignature = undefined;
  shell.hostValuesProblem = undefined;
  shell.hostReadsSignature = undefined;
  if (shell.textLocaleValue !== undefined || shell.textCatalogValue !== undefined) {
    // Words set before the markup was drawn (a host sets them on creation): the English in the markup gives way.
    shell.applyShellTexts();
  }
  shell.documentsEl = shell.rootNode.querySelector("[data-documents]") as HTMLDivElement;
  // Fresh markup: whatever the tabs last drew is gone with it.
  shell.documentsSignature = undefined;
  shell.modeActionsEl = shell.rootNode.querySelector("[data-mode-actions]") as HTMLElement;
  // The workspace tabs: one Tab stop, arrows between the tabs, Enter or Space to open one.
  const tablist = shell.rootNode.querySelector<HTMLElement>(".workspace-tabs");
  tablist?.addEventListener("keydown", (event: KeyboardEvent) => {
    const tabs = [...tablist.querySelectorAll<HTMLElement>("[data-workspace-tab]:not([hidden])")];
    const at = tabs.indexOf(event.target as HTMLElement);
    if (at < 0) {
      return;
    }
    const next = event.key === "ArrowRight" ? tabs[(at + 1) % tabs.length] : event.key === "ArrowLeft" ? tabs[(at - 1 + tabs.length) % tabs.length] : event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1] : undefined;
    if (next) {
      event.preventDefault();
      for (const tab of tabs) tab.tabIndex = tab === next ? 0 : -1;
      next.focus();
    }
  });
  // The narrow bar's menu: a switch the guard holds puts the menu back until it goes through.
  const workspaceMenu = shell.rootNode.querySelector<HTMLSelectElement>("[data-workspace-menu]");
  workspaceMenu?.addEventListener("change", () => {
    const id = workspaceMenu.value;
    if (isWorkspace(id) && !shell.setWorkspace(id)) {
      workspaceMenu.value = shell.workspaceValue;
    }
  });
  // The outline marks the components the canvas is hiding, so it stays an index of the whole form.
  shell.outlineEl.hiddenIds = () => shell.canvasEl.hiddenComponentIds();
  // The canvas's and the outline's Undo and Redo keys go through the shell's one Undo.
  shell.outlineEl.historyStep = shell.surfaceHistoryStep;
  shell.fieldsEl.historyStep = shell.surfaceHistoryStep;
  shell.canvasEl.historyStep = shell.surfaceHistoryStep;
  // Host controls arriving on, or leaving, the leading slot decide whether the divider between
  // them and undo/redo shows.
  shell.rootNode.querySelectorAll("slot").forEach((slot) => {
    slot.addEventListener("slotchange", () => {
      // A host's strip items arrive or go: they follow the workspace like the shell's own.
      shell.applyWorkspace();
      shell.syncHostSeparator();
      shell.syncMenuHostSection();
      // A host item slotted after a panel opened shows its state at once, not at the next change.
      if (slot.name === "strip") {
        markHostStripItems(shell);
      }
    });
  });
  shell.syncHostSeparator();
  shell.translationsSource = shell.translationsSourceValue;
  shell.wireFileActions();
  shell.fileActions = shell.fileActionsValue;
  // The `features` list and `hidden-panels`: the strip and the parts of the bar, the
  // canvas and the inspector they leave out, before any panel is pointed at a controller or opened.
  shell.syncStripItems();
  shell.syncFeatureParts();

  // Fresh panels have no controller and no Form fields yet, and the bar has heard no controller
  // since a disconnect unbound it: the re-point below is made in full, whatever was pointed before.
  shell.pointedController = undefined;
  shell.fieldsSource = undefined;
  shell.renderDocuments();
  shell.applyPanelControllers();
  shell.applyTheme();
  shell.applyLayout();
  // The first draw of the panel state is the shell's own, not a move a host is told of.
  shell.quietPanel = true;
  try {
    shell.setPanel(shell.activePanel);
  } finally {
    shell.quietPanel = false;
  }
  shell.syncInspector();

  // The shadow root and the host outlive a rebuild of the markup, so these listeners are tied to one
  // controller per build: a reconnect rebuilds the DOM and would otherwise stack a second copy of each
  // (Full window toggled twice, Cmd+S saved twice).
  shell.shellListeners?.abort();
  const shellListeners = new AbortController();
  shell.shellListeners = shellListeners;
  const listen = (target: EventTarget, type: string, listener: (event: Event) => void): void => {
    target.addEventListener(type, listener, { signal: shellListeners.signal });
  };
  listen(shell.rootNode, "click", (event) => shell.onClick(event));
  listen(shell.rootNode, "change", (event) => shell.onChange(event));
  listen(shell.rootNode, "keydown", (event) => shell.onKeyDown(event as KeyboardEvent));
  listen(shell.rootNode, "focusout", (event) => shell.onFocusOut(event as FocusEvent));
  // The bar's locale switcher moves the form's locale; the event is composed, so it is heard here.
  listen(shell.rootNode, "locale-change", (event) => {
    shell.followBarLocale((event as CustomEvent<{ locale: string }>).detail?.locale);
  });
  // Languages: a text's component in Form, the Header & footer panel. Leaving goes
  // through the guard, so typed translations not applied are asked about first. The same event
  // goes the other way: a panel's "Open in Languages" line names the
  // component, and Languages opens filtered to it. The surface's own copy comes from the surface.
  listen(shell.rootNode, "builder-languages-goto", (event) => {
    const detail = (event as CustomEvent<BuilderLanguagesGotoDetail>).detail;
    if (detail?.kind === "chrome") {
      if (detail.partId) {
        shell.openLanguagesFor({ kind: "chrome", partId: detail.partId });
      }
      return;
    }
    const id = detail?.componentId;
    if (!id) {
      return;
    }
    if (shell.languagesEl !== undefined && event.composedPath().includes(shell.languagesEl)) {
      shell.leaveLanguagesFor(() => shell.activeMode.controller.select(id));
    } else {
      shell.openLanguagesFor({ componentId: id });
    }
  });
  // A panel asks for a workspace by name.
  listen(shell.rootNode, "builder-open-workspace", (event) => {
    const workspace = (event as CustomEvent<{ workspace: string }>).detail?.workspace;
    if (isWorkspace(workspace)) {
      shell.setWorkspace(workspace);
    }
  });
  // The Form panel's Header and Footer rows open the Header & footer panel on that region;
  // the event is composed, so it is heard here from the panel's own root.
  listen(shell.rootNode, "builder-open-panel", (event) => {
    const detail = (event as CustomEvent<BuilderOpenPanelDetail>).detail;
    if (detail?.panel === "chrome" && !shell.chromeItemHidden()) {
      shell.setPanel("chrome");
      // At once when the panel's chunk is on the page; else once it has loaded, if the panel is still the one open.
      const region = detail.region ?? "header";
      if (shell.chromePanelEl) {
        shell.chromePanelEl.focusRegion(region);
      } else {
        const host = shell.chromePanelHost;
        void shell.ensureLazyPanel("chrome").then(() => {
          if (shell.chromePanelEl && shell.chromePanelHost === host && shell.activePanel === "chrome") {
            shell.chromePanelEl.focusRegion(region);
          }
        });
      }
    } else if (detail?.panel === "form") {
      // The Header & footer panel's Save held back by a problem of the root's draft, whose box is here.
      shell.setPanel("form");
      shell.formSettingsEl.showProblem(detail.problem);
    }
  });
  // A Form panel row's button opens the mode that owns the row; the event is composed.
  listen(shell.rootNode, "builder-open-mode", (event) => {
    const detail = (event as CustomEvent<BuilderOpenModeDetail>).detail;
    if (!detail || !shell.modeMap.has(detail.mode)) {
      return;
    }
    if (detail.document !== undefined) {
      shell.selectDocument(detail.mode, detail.document);
    } else {
      shell.setMode(detail.mode);
    }
  });

  // The command palette: its bar button, and Ctrl+K / Cmd+K anywhere in the builder.
  listen(shell.rootNode, "click", (event) => {
    if ((event.target as HTMLElement | null)?.closest?.("[data-palette-open]")) {
      void shell.openPalette();
    }
    if ((event.target as HTMLElement | null)?.closest?.("[data-full-window]")) {
      shell.fullWindow = !shell.fullWindow;
    }
  });
  listen(shell, "keydown", (raw) => {
    const event = raw as KeyboardEvent;
    // Without the `palette` feature the key is the page's.
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k" && shell.featureEnabled("palette")) {
      event.preventDefault();
      void shell.openPalette();
    }
    // Save: the host's, when it lends one; otherwise the key is the page's.
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s" && shell.suppliedFileActions().save) {
      event.preventDefault();
      shell.fileSave();
    }
  });
  // Logic's read-only rules open their document's designer; its failure card retries.
  listen(shell.rootNode, "logic-open-document", (event) => {
    const detail = (event as CustomEvent<LogicOpenDocumentDetail>).detail;
    if (detail && shell.modeMap.has(detail.mode)) {
      shell.selectDocument(detail.mode, detail.documentId);
    }
  });
  // The rule editor's Pinned-by line asks for a test to open, or one to be written for the rule.
  listen(shell.rootNode, "builder-logic-open-test", (event) => {
    const detail = (event as CustomEvent<BuilderLogicOpenTestDetail>).detail;
    if (detail && typeof detail.entryId === "string" && detail.entryId !== "") {
      void shell.withTestsPanel((panel) => panel.openEntry?.(detail.entryId));
    }
  });
  // The Journeys mode tells the shell itself when a page or a journey takes another id, so a host that
  // wires the mode by hand needs no forwarding; it takes the path `followJourneyChange` takes.
  listen(shell.rootNode, "builder-journey-rename", (event) => {
    const detail = (event as CustomEvent<{ kind?: unknown; journeyId?: unknown; from?: unknown; to?: unknown }>).detail;
    if (detail?.kind !== "page" && detail?.kind !== "journey") {
      return;
    }
    shell.followJourneyChange({ reason: detail.kind === "page" ? "page-rename" : "journey-rename", renamed: { journeyId: detail.journeyId, from: detail.from, to: detail.to } });
  });
  // The canvas ends a recording by itself (the bar's Stop, Clear answers, Back to editing); the panel hears it here at
  // once instead of at its next paint. `stopRecording` is idempotent, so the panel's own stop echoing back is harmless.
  listen(shell.rootNode, "canvas-record-change", (event) => {
    const detail = (event as CustomEvent<{ recording?: boolean; ready?: boolean }>).detail;
    const recording = detail?.recording === true;
    shell.wrapEl?.toggleAttribute("data-tests-recording", recording);
    const panel = shell.testsPanelHost as (HTMLElement & { stopRecording?: () => void; recordingReady?: () => void }) | undefined;
    if (detail?.recording === false) {
      panel?.stopRecording?.();
    } else if (recording && detail?.ready === true) {
      // The Try it chunk arrived after Record started: the panel takes the form as it was before the first step.
      panel?.recordingReady?.();
    }
  });
  listen(shell.rootNode, "builder-logic-write-test", (event) => {
    const detail = (event as CustomEvent<BuilderLogicWriteTestDetail>).detail;
    if (detail && typeof detail.ruleId === "string" && detail.ruleId !== "") {
      void shell.withTestsPanel((panel) => panel.writeTestFor?.(detail.ruleId));
    }
  });
  listen(shell.rootNode, "click", (event) => {
    if ((event.target as HTMLElement | null)?.closest?.("[data-logic-retry]")) {
      shell.syncLogic();
    }
    if ((event.target as HTMLElement | null)?.closest?.("[data-languages-retry]")) {
      shell.syncLanguages();
    }
    if ((event.target as HTMLElement | null)?.closest?.("[data-print-retry]")) {
      shell.syncPrint();
    }
    if ((event.target as HTMLElement | null)?.closest?.("[data-data-retry]")) {
      shell.syncData();
    }
    if ((event.target as HTMLElement | null)?.closest?.("[data-overview-retry]")) {
      shell.syncOverview();
    }
    // A lazy strip panel's failure card.
    const panelRetry = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-panel-retry]")?.dataset.panelRetry;
    if (panelRetry === "chrome" || panelRetry === "variables") {
      void shell.ensureLazyPanel(panelRetry);
    }
  });
  // An overview's cards: Open puts the document's designer on the page; New starts the mode's add flow.
  listen(shell.rootNode, "overview-open", (event) => {
    const detail = (event as CustomEvent<OverviewOpenDetail>).detail;
    if (!detail) {
      return;
    }
    if (detail.documentId !== undefined && shell.modeMap.has(detail.mode)) {
      shell.selectDocument(detail.mode, detail.documentId);
    } else if (shell.modeMap.has(detail.mode)) {
      shell.setMode(detail.mode);
    }
  });
  listen(shell.rootNode, "overview-add", (event) => {
    const detail = (event as CustomEvent<OverviewAddDetail>).detail;
    const mode = detail ? shell.modeMap.get(detail.mode) : undefined;
    if (mode?.documents?.add) {
      // The popover opens under the overview's own New (the event comes from the overview element itself).
      const anchor = shell.overviewEl?.shadowRoot?.querySelector<HTMLElement>(`[data-overview-add="${mode.id}"]`) ?? undefined;
      void shell.addFromOverview(mode, anchor);
    }
  });
  // "‹ Journeys" / "‹ Layouts" on the bar in a designer: the form back on the page, the workspace kept, on its overview.
  listen(shell.rootNode, "click", (event) => {
    if ((event.target as HTMLElement | null)?.closest?.("[data-overview-back]")) {
      shell.backToOverview();
    }
  });
  // A click on empty canvas puts the side panel away with the selection (the canvas has asked about unsaved edits).
  listen(shell.rootNode, "canvas-background", () => {
    if (shell.activePanel !== undefined) {
      shell.setPanel(undefined);
    }
  });
  // Try it's panel takes the inspector's place: the drawer steps aside while the
  // canvas previews, the selection kept, so Back to editing brings the inspector back.
  listen(shell.rootNode, "canvas-preview-change", (event) => {
    const trying = (event as CustomEvent<{ previewing: boolean }>).detail?.previewing === true;
    shell.wrapEl?.toggleAttribute("data-trying", trying);
    // Try it in a designer's workspace tries the FORM: said before the canvas paints
    // (the setter dispatches this first), so its paint draws the form in the designer's place.
    // A host's own mode in the Form workspace tries its own tree.
    if (shell.canvasEl && event.target === shell.canvasEl) {
      const designer = isDesignerWorkspace(shell.workspaceValue) && shell.activeMode.id !== PRIMARY_BUILDER_MODE;
      shell.canvasEl.tryForm = trying && designer ? { controller: shell.ctrl, mode: shell.activeMode, workspace: shell.workspaceValue } : undefined;
    }
    // Back to editing: a mode previewing the answers (a PDF layout's field previews) catches up,
    // once the canvas's paint has put the tried answers back in its store.
    if (!trying) {
      queueMicrotask(() => {
        // What was typed in Try it is not the form's: the answers go with it, so the
        // edit canvas draws the form's defaults and the next Try it starts empty. After the paint, which hands a session's answers back first.
        if (shell.canvasEl &&!shell.canvasEl.previewing && Object.keys(shell.triedAnswers()).length > 0) {
          shell.canvasEl.clearTriedAnswers();
        }
        for (const mode of shell.modeMap.values()) {
          mode.valuesChanged?.();
        }
      });
    }
    // A phone's results sheet goes with the preview.
    if (!trying && shell.resultsOpen) {
      shell.setResults(false);
    }
    // The side column goes too: the page makes room for Try it's panel at the end, and a
    // drawer at the start would then lie over the form. It comes back on Back to editing,
    // unless the author opened another meanwhile.
    if (trying) {
      shell.panelBeforeTrying = shell.activePanel;
      // Record keeps the Tests drawer beside the form it writes from:
      // its live lines, Assert this and Stop stay in reach, and the
      // canvas keeps clear of it (data-tests-recording). A phone's sheet or a narrow drawer
      // would cover the form, so there it folds as any panel does and the bar keeps Stop recording.
      const recordingHere = shell.activePanel === "tests" && !shell.phone && !shell.narrow && shell.testsPanelRecording();
      if (shell.activePanel !== undefined && !recordingHere) {
        shell.enteringTry = true;
        try {
          shell.setPanel(undefined);
        } finally {
          shell.enteringTry = false;
        }
      }
    } else {
      // Back to editing ends a showing the Tests panel handed the canvas; the canvas ends its own, this is the shell's say.
      shell.showScenarioOnCanvas(undefined);
      const before = shell.panelBeforeTrying;
      shell.panelBeforeTrying = undefined;
      if (before !== undefined && shell.activePanel === undefined && !shell.phone) {
        shell.setPanel(before);
      }
    }
    shell.syncPhone();
  });
  // A surface's own editor up as a sheet on a phone: the shell dims and stills the bars.
  listen(shell.rootNode, "builder-sheet-change", (event) => {
    const surface = event.target as Element | null;
    if (!surface) {
      return;
    }
    if ((event as CustomEvent<{ open: boolean }>).detail?.open === true) {
      shell.surfaceSheets.add(surface);
    } else {
      shell.surfaceSheets.delete(surface);
    }
    shell.syncPhone();
  });
  // Try it's results sheet asks to go (its close, a problem's Go to).
  listen(shell.rootNode, "canvas-results-close", () => shell.setResults(false));
  // Its scrim is drawn inside the canvas, over the form: a tap anywhere but on the sheet puts the sheet away.
  shell.canvasEl.addEventListener(
    "click",
    (event) => {
      if (shell.resultsOpen && !event.composedPath().some((node) => node instanceof Element && node.hasAttribute("data-try-panel"))) {
        event.stopPropagation();
        shell.closeSheet();
      }
    },
    true
  );
  // Working on the form (a click on the canvas or a component's handle) puts away a palette the shell opened.
  shell.canvasEl.addEventListener("click", () => shell.dismissAutoPalette());
  // The canvas's Enter and the selection bar's Add logic open the inspector.
  listen(shell.rootNode, "canvas-edit-selection", () => {
    shell.openInspector();
    shell.propertiesEl.focusFirstField();
  });
  listen(shell.rootNode, "canvas-add-logic", () => {
    shell.openInspector();
    shell.propertiesEl.inspectorTab = "rules";
    shell.propertiesEl.focusFirstField();
  });

  // The sheet's edge being dragged: the readout follows it live, before the width is committed.
  listen(shell.rootNode, "canvas-sheet-resize", (event) => {
    const width = (event as CustomEvent<{ width: number }>).detail?.width;
    const readout = shell.rootNode.querySelector<HTMLElement>("[data-width-readout]");
    if (readout && typeof width === "number") {
      readout.hidden = false;
      readout.textContent = `${width}px`;
    }
  });

  // Collapse state of the properties panel -> the wrapper.
  listen(shell.rootNode, "panel-toggle", (event) => {
    const source = (event.composedPath()[0] as HTMLElement)?.closest?.(DATUM_BUILDER_PROPERTIES_TAG);
    if (source) {
      shell.wrapEl.toggleAttribute("data-props-collapsed", shell.propertiesEl.collapsed);
      // Narrow: the inspector opening as a drawer puts the side column's drawer away.
      if (!shell.propertiesEl.collapsed) {
        shell.yieldedProps = false;
      }
      if ((shell.narrow || shell.medium) && !shell.propertiesEl.collapsed && shell.activePanel !== undefined) {
        shell.setPanel(undefined);
      }
      shell.savePanels();
    }
  });

  // Resizers.
  listen(shell.rootNode, "mousedown", (event) => {
    const target = event.target as HTMLElement;
    const kind = target.dataset?.resizer;
    if (kind !== "side" && kind !== "props") {
      return;
    }
    const varName = kind === "side" ? "--db-side-w" : "--db-props-w";
    const measured = (kind === "side" ? shell.rootNode.querySelector<HTMLElement>("[data-side]") : shell.propertiesEl)?.getBoundingClientRect?.().width;
    const current =
      measured && measured > 0
        ? measured
        : parseInt(getComputedStyle(shell.wrapEl).getPropertyValue(varName), 10) || (kind === "side" ? 240 : 300);
    shell.drag = { kind, startX: (event as MouseEvent).clientX, startW: current };
    shell.wrapEl.toggleAttribute("data-resizing", true);
    event.preventDefault();
  });

  /*
   * Keeps a builder drag "live" everywhere inside the shell.
   *
   * A `dragover` that does not `preventDefault()` means "cannot drop here", and the browser
   * answers by replacing the copy badge with the no-entry cursor. Only the canvas has real
   * drop targets, so a palette drag would lose its green "+" the moment it left the
   * palette button — before it had gone anywhere. Accepting the drag at the wrapper keeps
   * the badge for the whole gesture; the canvas still decides where anything actually lands,
   * and a drop that never reached it simply does nothing.
   */
  listen(shell.rootNode, "dragover", (event) => {
    const dragEvent = event as DragEvent;
    const transfer = dragEvent.dataTransfer;
    if (!transfer || !Array.from(transfer.types ?? []).includes(BUILDER_DRAG_MIME_TYPE)) {
      return;
    }
    dragEvent.preventDefault();
    transfer.dropEffect = transfer.effectAllowed === "copy" ? "copy" : "move";
  });
  // Since the wrapper accepts the drag, it must also swallow a drop that lands on its own
  // chrome — an unhandled drop is a navigation in some browsers.
  listen(shell.rootNode, "drop", (event) => event.preventDefault());

  window.addEventListener("mousemove", shell.onMouseMove);
  window.addEventListener("mouseup", shell.onMouseUp);
}

/**
 * The divider between the leading controls and undo/redo shows only when there is
 * something before it: the file actions, or whatever the host slotted.
 */
export function syncHostSeparator(shell: ShellDomHost): void {
  const slot = shell.rootNode.querySelector<HTMLSlotElement>('slot[name="toolbar-start"]');
  const sep = shell.rootNode.querySelector<HTMLElement>("[data-host-sep]");
  if (!slot || !sep) {
    return;
  }
  const slotted = slot
    .assignedNodes({ flatten: true })
    .some((node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== ""));
  sep.hidden = !slotted;
}
