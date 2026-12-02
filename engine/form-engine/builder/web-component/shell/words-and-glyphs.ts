/**
 * The shell's words and glyphs, painted in place: the builder text catalog's words on the
 * shell's markup and its panels, the formula functions the editors offer, and the icon set's
 * glyphs. Functions over the builder element, which keeps the catalog and the icon set.
 */
import type { BuilderWords, BuilderTextCatalog, BuilderTextKey } from "../../logic/builder-texts.js";
import { formulaFunctionRows } from "../../formula/feel-functions.js";
import type {
  FormulaFunctionsSource,
  DatumBuilderCanvasElement,
  DatumBuilderFormPanelElement,
  DatumBuilderPropertiesElement,
  DatumBuilderToolbarElement
} from "../builder-panels.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { renderIcon, type IconSet } from "../../../render/icons/icon-set.js";
import type { DatumIconName } from "../../../render/icons/icon-names.js";
import { adoptRootStyles } from "../../../render/web-component/root-styles.js";
import type { BuilderMode } from "../builder-modes.js";
import type { DatumBuilderOutlineElement } from "../builder-outline.js";
import type { DatumBuilderFormFieldsElement } from "../builder-form-fields-panel.js";
import type { DatumBuilderChromePanelElement } from "../builder-chrome-panel.js";
import type { DatumBuilderVariablesPanelElement } from "../builder-variables-panel.js";
import type { DatumBuilderTestsPanelElement } from "../builder-tests-panel.js";
import type { DatumBuilderPaletteElement } from "../../palette/command-palette.js";
import type { DatumBuilderOverviewElement } from "../../overview/overview-surface.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderOptions } from "./element-types.js";
import { SHELL_PANELS, panelLabel, panelTitle, panelShort } from "./strip-panels.js";

/** The glyphs the shell repaints in place when its icon set changes (the show-hidden toggle's is painted with its state). */
export const SHELL_GLYPHS: ReadonlyArray<DatumIconName> = [
  "undo",
  "redo",
  "preview-width",
  "binding",
  "form-panel",
  "chrome-panel",
  "components-panel",
  "fields-panel",
  "outline-panel",
  "variables-panel",
  "tests-panel",
  "validate",
  "view-panel",
  "settings-panel",
  "document-menu",
  "new-form",
  "open-form",
  "download-form"
];

/** What repainting the shell's words and glyphs reads and drives on the builder element. */
export interface WordsAndGlyphsHost {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  optionsState: DatumBuilderOptions;
  toolbarEl: DatumBuilderToolbarElement;
  outlineEl: DatumBuilderOutlineElement;
  fieldsEl: DatumBuilderFormFieldsElement;
  canvasEl: DatumBuilderCanvasElement;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelEl: DatumBuilderChromePanelElement | undefined;
  variablesPanelEl: DatumBuilderVariablesPanelElement | undefined;
  testsPanelEl: DatumBuilderTestsPanelElement | undefined;
  sourcesSignature: string | undefined;
  readonly modeMap: Map<string, BuilderMode>;
  logicEl: DatumBuilderLogicElement | undefined;
  formulaFunctionsValue: FormulaFunctionsSource | undefined;
  formulaReferenceHrefValue: string | undefined;
  textLocaleValue: string | undefined;
  textCatalogValue: BuilderTextCatalog | undefined;
  readonly words: BuilderWords;
  paletteEl: DatumBuilderPaletteElement | undefined;
  overviewEl: DatumBuilderOverviewElement | undefined;
  dataEl: DatumBuilderDataElement | undefined;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  printEl: DatumBuilderPrintElement | undefined;
  phone: boolean;
  menuOpen: boolean;
  applyWorkspaceCounts(): void;
  textKey(key: BuilderTextKey): BuilderTextKey;
  syncOverviewBack(): void;
  applyPanelTexts(): void;
  feedVariablesFunctions(panel: DatumBuilderVariablesPanelElement): void;
  renderAddRail(): void;
  syncFullWindow(): void;
  iconSet(): IconSet;
  syncFileActions(): void;
  syncBar(): void;
  applyTestsCount(): void;
  syncSaveCue(): void;
  syncTopRow(): void;
  syncSheets(): void;
  renderMenu(): void;
  renderDocuments(): void;
  placeModeActions(mode?: BuilderMode | undefined): void;
}

/**
 * The builder's words for the shell chrome (the strip, the View and Settings panels, the
 * rail), applied in place: the strip items' names and tooltips, then every element of the
 * wrapper's markup that carries a `data-t` key (its text) or `data-t-attr` (`attr:key;...`).
 * No canvas repaint; the panels and surfaces take the catalog through {@link applyPanelTexts}.
 */
export function applyShellTexts(shell: WordsAndGlyphsHost): void {
  const root = shell.rootNode;
  if (!root) {
    return;
  }
  for (const panel of SHELL_PANELS) {
    const item = root.querySelector<HTMLElement>(`[data-strip] [data-panel="${panel.id}"]`);
    if (!item) {
      continue;
    }
    item.setAttribute("data-tip", panelTitle(panel, shell.words));
    item.setAttribute("aria-label", panelLabel(panel, shell.words));
    const caption = item.querySelector<HTMLElement>(".strip-label");
    if (caption) {
      caption.textContent = panelShort(panel, shell.words);
    }
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-t]")) {
    element.textContent = shell.words.text(shell.textKey(element.dataset.t as BuilderTextKey));
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-t-attr]")) {
    for (const pair of (element.dataset.tAttr ?? "").split(";")) {
      const [name, key] = pair.split(":");
      if (name && key) {
        element.setAttribute(name, shell.words.text(key as BuilderTextKey));
      }
    }
  }
  shell.applyPanelTexts();
  shell.syncOverviewBack();
  // The loop above reset the Tests item's name to its label: its count goes back into it.
  shell.applyTestsCount();
  // The handle's name is the catalog's too (set by the sheet sync, not by a data-t key).
  if (shell.phone) {
    shell.syncSheets();
  }
  // The rail follows the words too, once there is a mode to list the types of.
  if (shell.modeMap.size > 0) {
    shell.renderAddRail();
  }
  if (shell.ctrl) {
    // The sources list and the width and theme tooltips are built from the controller's state.
    shell.sourcesSignature = undefined;
    shell.syncBar();
    shell.placeModeActions();
    // What the code (not a data-t key) writes: the tabs' problem names, the file menu, the full-window button, the document label, the drawer.
    shell.applyWorkspaceCounts();
    shell.syncFileActions();
    shell.syncSaveCue();
    shell.syncFullWindow();
    shell.renderDocuments();
    shell.syncTopRow();
    if (shell.menuOpen) {
      shell.renderMenu();
    }
  }
}

/** The form's controller words its own messages (class-name checks, catalog row labels) in the builder's locale and catalog. */
export function syncControllerWords(shell: WordsAndGlyphsHost): void {
  shell.ctrl?.setTextWords({ locale: shell.textLocaleValue, catalog: () => shell.textCatalogValue });
}

/** Hands the builder's locale and catalog to the panels and surfaces that draw their own words. */
export function applyPanelTexts(shell: WordsAndGlyphsHost): void {
  const locale = shell.textLocaleValue;
  const catalog = shell.textCatalogValue;
  for (const element of [shell.outlineEl, shell.fieldsEl, shell.toolbarEl, shell.variablesPanelEl, shell.testsPanelEl, shell.chromePanelEl, shell.dataEl, shell.languagesEl, shell.printEl, shell.overviewEl, shell.paletteEl, shell.canvasEl]) {
    if (element) {
      element.textLocale = locale;
      element.textCatalog = catalog;
    }
  }
}

/** Hands the wired functions and the reference link to every panel that writes or lists formulas. */
export function applyFormulaFunctions(shell: WordsAndGlyphsHost): void {
  const source = shell.formulaFunctionsValue;
  if (shell.canvasEl) {
    // The canvas preview parses and evaluates a rule calling a plugin function.
    shell.canvasEl.formulaFunctions = source;
  }
  for (const mode of shell.modeMap.values()) {
    // A mode that previews answers itself (the PDF designer's field previews) takes them too.
    mode.formulaFunctions = source;
  }
  if (shell.logicEl) {
    shell.logicEl.formulaFunctions = source;
    shell.logicEl.referenceHref = shell.formulaReferenceHrefValue;
    shell.logicEl.locale = shell.textLocaleValue;
    shell.logicEl.catalog = shell.textCatalogValue;
  }
  if (shell.propertiesEl) {
    shell.propertiesEl.formulaFunctions = source;
    shell.propertiesEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
    shell.propertiesEl.textLocale = shell.textLocaleValue;
    shell.propertiesEl.textCatalog = shell.textCatalogValue;
  }
  if (shell.formSettingsEl) {
    shell.formSettingsEl.formulaFunctions = source;
    shell.formSettingsEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
    shell.formSettingsEl.textLocale = shell.textLocaleValue;
    shell.formSettingsEl.textCatalog = shell.textCatalogValue;
  }
  if (shell.variablesPanelEl) {
    shell.feedVariablesFunctions(shell.variablesPanelEl);
  }
  // The Tests panel parses and runs scenarios with the plugin functions a host wired.
  if (shell.testsPanelEl) {
    shell.testsPanelEl.formulaFunctions = source;
  }
  if (shell.printEl) {
    shell.printEl.formulaFunctions = source;
  }
}

/** The Variables panel's share of {@link applyFormulaFunctions}: the functions it lists, the reference link, its words. */
export function feedVariablesFunctions(shell: WordsAndGlyphsHost, panel: DatumBuilderVariablesPanelElement): void {
  panel.functions = formulaFunctionRows(shell.formulaFunctionsValue).map((row) => ({
    name: row.name,
    params: row.params,
    ...(row.variadic ? { variadic: true } : {}),
    group: row.group,
    summary: row.summary
  }));
  panel.referenceHref = shell.formulaReferenceHrefValue;
  panel.textLocale = shell.textLocaleValue;
  panel.textCatalog = shell.textCatalogValue;
}

/** Redraws the shell's own glyphs from the current set, and writes the set's CSS beside them. */
export function paintIcons(shell: WordsAndGlyphsHost): void {
  const icons = shell.iconSet();
  for (const name of SHELL_GLYPHS) {
    for (const slot of shell.rootNode.querySelectorAll<HTMLElement>(`[data-glyph="${name}"]`)) {
      slot.innerHTML = renderIcon(icons, name);
    }
  }
  const style = shell.rootNode.querySelector<HTMLStyleElement>("style[data-icon-css]");
  if (style) {
    style.textContent = icons.css ?? "";
  } else {
    adoptRootStyles(shell.rootNode, "icons", icons.css);
  }
  shell.syncBar();
}

/** Hands the shell's icon set to its panels, whichever mode is on the page. */
export function applyPanelIcons(shell: WordsAndGlyphsHost): void {
  const icons = shell.optionsState.icons;
  shell.toolbarEl.icons = icons;
  shell.outlineEl.icons = icons;
  shell.fieldsEl.icons = icons;
  shell.canvasEl.icons = icons;
  shell.propertiesEl.icons = icons;
  shell.formSettingsEl.icons = icons;
  if (shell.chromePanelEl) {
    shell.chromePanelEl.icons = icons;
  }
  if (shell.variablesPanelEl) {
    shell.variablesPanelEl.icons = icons;
  }
  if (shell.testsPanelEl) {
    shell.testsPanelEl.icons = icons;
  }
}
