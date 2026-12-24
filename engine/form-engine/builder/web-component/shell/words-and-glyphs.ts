/**
 * The shell's words and glyphs, painted in place: the builder text catalog's words on the
 * shell's markup and its panels, the formula functions the editors offer, and the icon set's
 * glyphs. Functions over the builder element, which keeps the catalog and the icon set.
 */
import type { BuilderTextKey } from "../../logic/builder-texts.js";
import { formulaFunctionRows } from "../../formula/feel-functions.js";
import { renderIcon } from "../../../render/icons/icon-set.js";
import type { DatumIconName } from "../../../render/icons/icon-names.js";
import { adoptRootStyles } from "../../../render/web-component/root-styles.js";
import type { DatumBuilderVariablesPanelElement } from "../../variables/builder-variables-panel.js";
import { SHELL_PANELS, panelName, panelTitle, panelShort } from "./strip-panels.js";
import type { ShellInternals } from "./shell-internals.js";
import { textKey } from "./features.js";
import { syncOverviewBack } from "./workspace-surfaces.js";
import { applyTestsCount } from "./tests-wiring.js";
import { syncSheets, syncSaveCue, syncTopRow } from "./phone-tier.js";
import { drawnParts, renderAddRail } from "./shell-dom.js";
import { syncBar } from "./bar-controls.js";
import { placeModeActions, renderDocuments } from "./modes-and-documents.js";
import { applyWorkspaceCounts } from "./workspaces.js";
import { syncFileActions } from "./file-actions.js";
import { syncSettingsLabel } from "./inspection.js";
import { syncFullWindow } from "./layout-and-scheme.js";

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

/**
 * The builder's words for the shell chrome (the strip, the View and Settings panels, the
 * rail), applied in place: the strip items' names and tooltips, then every element of the
 * wrapper's markup that carries a `data-t` key (its text) or `data-t-attr` (`attr:key;...`).
 * No canvas repaint; the panels and surfaces take the catalog through {@link applyPanelTexts}.
 */
export function applyShellTexts(shell: ShellInternals): void {
  const root = shell.rootNode;
  for (const panel of SHELL_PANELS) {
    const item = root.querySelector<HTMLElement>(`[data-strip] [data-panel="${panel.id}"]`);
    if (!item) {
      continue;
    }
    item.setAttribute("data-tip", panelTitle(panel, shell.words));
    item.setAttribute("aria-label", panelName(panel, shell.words));
    const caption = item.querySelector<HTMLElement>(".strip-label");
    if (caption) {
      caption.textContent = panelShort(panel, shell.words);
    }
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-t]")) {
    element.textContent = shell.words.text(textKey(shell, element.dataset.t as BuilderTextKey));
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-t-attr]")) {
    for (const pair of (element.dataset.tAttr ?? "").split(";")) {
      const [name, key] = pair.split(":");
      if (name && key) {
        element.setAttribute(name, shell.words.text(key as BuilderTextKey));
      }
    }
  }
  applyPanelTexts(shell);
  syncSettingsLabel(shell);
  syncOverviewBack(shell);
  // The loop above reset the Tests item's name to its label: its count goes back into it.
  applyTestsCount(shell);
  // The handle's name is the catalog's too (set by the sheet sync, not by a data-t key).
  if (shell.phone) {
    syncSheets(shell);
  }
  // The rail follows the words too, once there is a mode to list the types of.
  if (shell.modeMap.size > 0) {
    renderAddRail(shell);
  }
  // The sources list and the width and theme tooltips are built from the controller's state.
  shell.sourcesSignature = undefined;
  syncBar(shell);
  placeModeActions(shell);
  // What the code (not a data-t key) writes: the tabs' problem names, the file menu, the full-window button, the document label, the drawer.
  applyWorkspaceCounts(shell);
  syncFileActions(shell);
  syncSaveCue(shell);
  syncFullWindow(shell);
  renderDocuments(shell);
  syncTopRow(shell);
  if (shell.menuOpen) {
    shell.renderMenu();
  }
}

/**
 * The form's controller words its own messages (class-name checks, catalog row labels) in the
 * builder's locale and catalog, and each mode its documents' controllers' and its own.
 */
export function syncControllerWords(shell: ShellInternals): void {
  shell.ctrl.setTextWords({ locale: shell.textLocaleValue, catalog: () => shell.textCatalogValue });
  for (const mode of shell.modeMap.values()) {
    mode.wordsChanged?.();
  }
}

/** Hands the builder's locale and catalog to the panels and surfaces that draw their own words. */
export function applyPanelTexts(shell: ShellInternals): void {
  const locale = shell.textLocaleValue;
  const catalog = shell.textCatalogValue;
  for (const element of [
    shell.outlineEl,
    shell.fieldsEl,
    shell.toolbarEl,
    shell.variablesPanelEl,
    shell.testsPanelEl,
    shell.chromePanelEl,
    shell.dataEl,
    shell.languagesEl,
    shell.printEl,
    shell.overviewEl,
    shell.paletteEl,
    shell.canvasEl
  ]) {
    if (element) {
      element.textLocale = locale;
      element.textCatalog = catalog;
    }
  }
}

/** Hands the wired functions and the reference link to every panel that writes or lists formulas. */
export function applyFormulaFunctions(shell: ShellInternals): void {
  const source = shell.formulaFunctionsValue;
  const parts = drawnParts(shell);
  if (parts.canvasEl) {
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
  if (parts.propertiesEl) {
    shell.propertiesEl.formulaFunctions = source;
    shell.propertiesEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
    shell.propertiesEl.textLocale = shell.textLocaleValue;
    shell.propertiesEl.textCatalog = shell.textCatalogValue;
  }
  if (parts.formSettingsEl) {
    shell.formSettingsEl.formulaFunctions = source;
    shell.formSettingsEl.formulaReferenceHref = shell.formulaReferenceHrefValue;
    shell.formSettingsEl.textLocale = shell.textLocaleValue;
    shell.formSettingsEl.textCatalog = shell.textCatalogValue;
  }
  if (shell.variablesPanelEl) {
    feedVariablesFunctions(shell, shell.variablesPanelEl);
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
export function feedVariablesFunctions(shell: ShellInternals, panel: DatumBuilderVariablesPanelElement): void {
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
export function paintIcons(shell: ShellInternals): void {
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
  syncBar(shell);
}

/** Hands the shell's icon set to its panels, whichever mode is on the page. */
export function applyPanelIcons(shell: ShellInternals): void {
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
