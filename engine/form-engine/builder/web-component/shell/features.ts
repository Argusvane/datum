/**
 * What the `features` list and `hidden-panels` leave on the page: the strip's items, the
 * bar's parts, the words that change with them, the panels a workspace may open and the Form
 * fields panel a journey's step offers. Functions over the builder element, which keeps the list.
 */
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode, type BuilderModeFormFields } from "../builder-modes.js";
import type { DatumBuilderCanvasElement, DatumBuilderFormPanelElement, DatumBuilderPropertiesElement } from "../builder-panels.js";
import type { DatumBuilderFormFieldsElement } from "../builder-form-fields-panel.js";
import type { DatumBuilderChromePanelElement } from "../builder-chrome-panel.js";
import type { DatumBuilderTestsPanelElement } from "../builder-tests-panel.js";
import { featureOn, panelAllowed, type BuilderFeature, type BuilderFeatureSet } from "../builder-features.js";
import type { DatumBuilderPaletteElement } from "../../palette/command-palette.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel } from "./element-types.js";
import type { BuilderWorkspace, FormWorkspace } from "./workspace-ids.js";
import { type ShellPanel, SHELL_PANELS, WORKSPACE_DEFAULT_PANEL } from "./strip-panels.js";

/** The markup keys whose words depend on the `features` list (see textKey); read again as the list changes. */
export const FEATURE_WORD_KEYS: ReadonlySet<string> = new Set(["shell.bottom.try", "view.showHidden.label", "view.showHidden.note"]);

/** What the `features` list and the hidden panels read and drive on the builder element. */
export interface FeaturesHost {
  readonly rootNode: ShadowRoot;
  fieldsEl: DatumBuilderFormFieldsElement;
  fieldsSource: BuilderModeFormFields | undefined;
  fieldsOff: (() => void) | undefined;
  canvasEl: DatumBuilderCanvasElement;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelEl: DatumBuilderChromePanelElement | undefined;
  wrapEl: HTMLDivElement;
  activeMode: BuilderMode;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  lastFormWorkspace: FormWorkspace;
  featuresValue: BuilderFeatureSet;
  hiddenPanelsValue: string[];
  managedSettingsValue: string[];
  logicEl: DatumBuilderLogicElement | undefined;
  readonly words: BuilderWords;
  paletteEl: DatumBuilderPaletteElement | undefined;
  dataEl: DatumBuilderDataElement | undefined;
  printEl: DatumBuilderPrintElement | undefined;
  availableWorkspaces(): BuilderWorkspace[];
  featureEnabled(feature: BuilderFeature): boolean;
  textKey(key: BuilderTextKey): BuilderTextKey;
  panelOff(id: string | undefined): boolean;
  usablePanel(panel: DatumBuilderPanel | undefined): DatumBuilderPanel | undefined;
  findingsMode: BuilderMode | undefined;
  findingsOff: (() => void) | undefined;
  syncStripItems(): void;
  syncFeatureParts(): void;
  leaveRemovedWorkspace(target: BuilderWorkspace): void;
  renderAddRail(): void;
  applyWorkspace(): void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  syncTestsPanelFeatures(panel?: DatumBuilderTestsPanelElement | undefined): void;
  feedTestsPins(): void;
  syncPhone(): void;
}

/**
 * The key a text is read under where the builder leaves a part out: with Try it
 * off the canvas offers "Preview", so the bar, the menu and the commands say Preview too, not
 * Try it; with Logic off the View panel's hidden-components row does not speak of rules.
 */
export function textKey(shell: FeaturesHost, key: BuilderTextKey): BuilderTextKey {
  const previewOnly = !shell.featureEnabled("try-it");
  const noRules = !shell.featureEnabled("logic");
  switch (key) {
    case "shell.bottom.try":
      return previewOnly ? "shell.bottom.preview" : key;
    case "shell.menu.tryIt":
      return previewOnly ? "shell.menu.preview" : key;
    case "shell.command.tryIt":
      return previewOnly ? "shell.command.preview" : key;
    case "shell.sheet.results":
      return previewOnly ? "shell.sheet.results.preview" : key;
    case "shell.sheet.try":
      return previewOnly ? "shell.sheet.try.preview" : key;
    case "view.showHidden.label":
      return noRules ? "view.showHidden.label.noLogic" : key;
    case "view.showHidden.note":
      return noRules ? "view.showHidden.note.noLogic" : previewOnly ? "view.showHidden.note.preview" : key;
    default:
      return key;
  }
}

export function applyFeatures(shell: FeaturesHost, next: BuilderFeatureSet): void {
  shell.featuresValue = next;
  syncFeatures(shell);
}

/** Whether the panel is left off the strip: by the `features` list or by `hidden-panels`. A host's own panels are never. */
export function panelOff(shell: FeaturesHost, id: string | undefined): boolean {
  return id !== undefined && SHELL_PANELS.some((panel) => panel.id === id) && (!panelAllowed(shell.featuresValue, id) || shell.hiddenPanelsValue.includes(id));
}

/** The panel to open for the one asked: itself, or the workspace's own when it is left off (none when that is too). */
export function usablePanel(shell: FeaturesHost, panel: DatumBuilderPanel | undefined): DatumBuilderPanel | undefined {
  if (!shell.panelOff(panel) && !(panel === "fields" && !fieldsOffered(shell))) {
    return panel;
  }
  const fallback = WORKSPACE_DEFAULT_PANEL[shell.workspaceValue];
  return fallback !== undefined && !shell.panelOff(fallback) ? fallback : undefined;
}

/** Whether the strip's item for a shell panel is put away: the panel is left off, or the tab offers no such panel. */
export function stripItemHidden(shell: FeaturesHost, panel: ShellPanel): boolean {
  if (shell.panelOff(panel.id)) {
    return true;
  }
  // The header and footer are the form's: another mode's document has none.
  if (panel.id === "chrome") {
    return shell.activeMode.id !== PRIMARY_BUILDER_MODE;
  }
  // The form's fields are offered beside a journey's step, while the mode draws one (the Step view).
  if (panel.id === "fields") {
    return !fieldsOffered(shell);
  }
  return false;
}

/** Points the root panel's findings card at the mode on the page (`BuilderMode.findings`): none on a mode without them. */
export function watchFindings(shell: FeaturesHost): void {
  const mode = shell.activeMode;
  if (mode !== shell.findingsMode) {
    shell.findingsOff?.();
    shell.findingsMode = mode;
    shell.findingsOff = mode.subscribeFindings?.(() => syncFindings(shell));
  }
  syncFindings(shell);
}

export function syncFindings(shell: FeaturesHost): void {
  if (shell.formSettingsEl) {
    shell.formSettingsEl.modeFindings = shell.activeMode.findings?.() ?? [];
    shell.formSettingsEl.modeChoices = shell.activeMode.rootChoices?.() ?? [];
  }
}

/** Whether the mode on the page offers the Form fields panel now (a journey's Step view is up). */
export function fieldsOffered(shell: FeaturesHost): boolean {
  return shell.activeMode.formFields?.offered() === true;
}

/**
 * Points the Form fields panel at the mode on the page and hears when the mode's offer changes
 * (the Step view going up or down): the strip's item follows, and an open panel gives way to
 * the workspace's own once it is no longer offered.
 */
export function watchFormFields(shell: FeaturesHost): void {
  const source = shell.activeMode.formFields;
  if (source === shell.fieldsSource) {
    return;
  }
  shell.fieldsOff?.();
  shell.fieldsSource = source;
  shell.fieldsEl.fields = source;
  shell.fieldsOff = source?.subscribe(() => syncFieldsOffer(shell));
  syncFieldsOffer(shell);
}

export function syncFieldsOffer(shell: FeaturesHost): void {
  if (!shell.wrapEl) {
    return;
  }
  shell.syncStripItems();
  const open = shell.usablePanel(shell.activePanel);
  if (open !== shell.activePanel) {
    shell.setPanel(open);
  }
  shell.syncPhone();
}

export function syncStripItems(shell: FeaturesHost): void {
  for (const panel of SHELL_PANELS) {
    const item = shell.rootNode?.querySelector<HTMLElement>(`[data-strip] [data-panel="${panel.id}"]`);
    if (item) {
      item.hidden = stripItemHidden(shell, panel);
    }
  }
}

/**
 * Brings the shell in line with the `features` list and `hidden-panels` (a change after connect
 * included): a workspace left off gives way to the first one that is on, the strip loses the
 * items of panels left off and an open one gives way to the workspace's own, and the bar, the
 * canvas, the inspector and the surfaces lose the parts the list leaves out. No chunk is
 * fetched for any of it.
 */
export function syncFeatures(shell: FeaturesHost): void {
  if (!shell.wrapEl) {
    return;
  }
  const available = shell.availableWorkspaces();
  if (!available.includes(shell.workspaceValue) && available[0]) {
    shell.leaveRemovedWorkspace(available[0]);
  }
  // The way back from a designer must not lead to a workspace the list no longer allows.
  if (!available.includes(shell.lastFormWorkspace)) {
    shell.lastFormWorkspace = "form";
  }
  shell.syncStripItems();
  const open = shell.usablePanel(shell.activePanel);
  if (open !== shell.activePanel) {
    shell.setPanel(open);
  }
  shell.syncFeatureParts();
  shell.applyWorkspace();
  shell.renderAddRail();
}

/** The parts of the bar, the canvas, the inspector and the surfaces that a feature owns; idempotent, so any repaint may call it. */
export function syncFeatureParts(shell: FeaturesHost): void {
  if (!shell.wrapEl) {
    return;
  }
  const on = (feature: BuilderFeature): boolean => featureOn(shell.featuresValue, feature);
  const palette = shell.rootNode.querySelector<HTMLElement>("[data-palette-open]");
  if (palette) {
    palette.hidden = !on("palette");
  }
  if (!on("palette") && shell.paletteEl?.isOpen) {
    shell.paletteEl.close();
  }
  shell.canvasEl.canvasFeatures = { tryIt: on("try-it"), logic: on("logic") };
  shell.syncTestsPanelFeatures();
  applyFeatureWords(shell);
  // The parts a workspace owns go with its feature: Download as PDF with pdf, the On paper
  // group with print, Formulas with logic.
  const inspector = {
    json: on("json"),
    translations: on("translations"),
    advancedFields: on("advanced-fields"),
    headerFooter: on("header-footer"),
    pdf: on("pdf"),
    print: on("print"),
    logic: on("logic")
  };
  shell.propertiesEl.managedSettings = shell.managedSettingsValue;
  shell.formSettingsEl.managedSettings = shell.managedSettingsValue;
  shell.propertiesEl.inspectorFeatures = inspector;
  shell.formSettingsEl.inspectorFeatures = inspector;
  // Rules are Logic's: the inspector's Rules tab goes with the feature, whatever the mode offers.
  const rules = shell.activeMode.inspector?.rules !== false && on("logic");
  shell.propertiesEl.showRulesTab = rules;
  shell.formSettingsEl.showRulesTab = rules;
  // What Submit does while the form is tried is Try it's.
  const submit = shell.rootNode.querySelector<HTMLElement>("[data-settings-submit]");
  if (submit) {
    submit.hidden = !on("try-it");
  }
  const hostValues = shell.rootNode.querySelector<HTMLElement>("[data-settings-host]");
  if (hostValues) {
    hostValues.hidden = !on("try-it");
  }
  syncSurfaceFeatures(shell);
}

/** The words that depend on a feature (see {@link textKey}), written again as the `features` list changes; a value already there costs no paint. */
export function applyFeatureWords(shell: FeaturesHost): void {
  const selector = [...FEATURE_WORD_KEYS].map((key) => `[data-t="${key}"]`).join(", ");
  for (const element of shell.rootNode.querySelectorAll<HTMLElement>(selector)) {
    const text = shell.words.text(shell.textKey(element.dataset.t as BuilderTextKey));
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }
}

/**
 * The parts of the lazy surfaces that a feature owns, by the properties they read before they
 * draw: the Data surface's import (`data-model`) and its Schema and Example views, and
 * the Header & footer panel's JSON menu. The JSON views are what would fetch the editor's chunk,
 * so with `json` left out no view is there to ask. A value the surface already has costs no paint.
 */
export function syncSurfaceFeatures(shell: FeaturesHost): void {
  const dataModel = featureOn(shell.featuresValue, "data-model");
  const json = featureOn(shell.featuresValue, "json");
  if (shell.dataEl) {
    shell.dataEl.importEnabled = dataModel;
    shell.dataEl.jsonEnabled = json;
  }
  if (shell.chromePanelEl) {
    shell.chromePanelEl.jsonEnabled = json;
    shell.chromePanelEl.translationsEnabled = featureOn(shell.featuresValue, "translations");
  }
  if (shell.logicEl) {
    shell.logicEl.openableDocuments = { pdf: featureOn(shell.featuresValue, "pdf"), journeys: featureOn(shell.featuresValue, "journeys") };
    // The Tests feature decides whether the surface has a Pinned-by line at all.
    shell.feedTestsPins();
  }
  if (shell.printEl) {
    shell.printEl.testsEnabled = featureOn(shell.featuresValue, "tests");
  }
}
