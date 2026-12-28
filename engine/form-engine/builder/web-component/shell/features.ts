/**
 * What the `features` list and `hidden-panels` leave on the page: the strip's items, the
 * bar's parts, the words that change with them, the panels a workspace may open and the Form
 * fields panel a journey's step offers. Functions over the builder element, which keeps the list.
 */
import type { BuilderTextKey } from "../../logic/builder-texts.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode } from "./builder-modes.js";
import { featureOn, panelAllowed, type BuilderFeature, type BuilderFeatureSet } from "./builder-features.js";
import type { DatumBuilderPanel } from "./element-types.js";
import { type ShellPanel, SHELL_PANELS, WORKSPACE_DEFAULT_PANEL } from "./strip-panels.js";
import type { ShellInternals } from "./shell-internals.js";
import { setPanel } from "./strip-panel-state.js";
import { syncPhone } from "./phone-tier.js";
import { leaveRemovedWorkspace } from "./workspaces.js";
import { drawnParts, renderAddRail } from "./shell-dom.js";
import { syncTestsPanelFeatures, feedTestsPins } from "./tests-wiring.js";

/** The markup keys whose words depend on the `features` list (see textKey); read again as the list changes. */
export const FEATURE_WORD_KEYS: ReadonlySet<string> = new Set(["view.showHidden.label", "view.showHidden.note"]);

/**
 * The key a text is read under where the builder leaves a part out: with Try it
 * off the canvas offers "Preview", so the bar, the menu and the commands say Preview too, not
 * Try it; with Logic off the View panel's hidden-components row does not speak of rules.
 */
export function textKey(shell: ShellInternals, key: BuilderTextKey): BuilderTextKey {
  const previewOnly = !shell.featureEnabled("try-it");
  const noRules = !shell.featureEnabled("logic");
  switch (key) {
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
      if (noRules) {
        return "view.showHidden.note.noLogic";
      }
      return previewOnly ? "view.showHidden.note.preview" : key;
    default:
      return key;
  }
}

export function applyFeatures(shell: ShellInternals, next: BuilderFeatureSet): void {
  shell.featuresValue = next;
  syncFeatures(shell);
}

/** Whether the panel is left off the strip: by the `features` list or by `hidden-panels`. A host's own panels are never. */
export function panelOff(shell: ShellInternals, id: string | undefined): boolean {
  return (
    id !== undefined &&
    SHELL_PANELS.some((panel) => panel.id === id) &&
    (!panelAllowed(shell.featuresValue, id) || shell.hiddenPanelsValue.includes(id))
  );
}

/** Whether `mode` shows the inspector's Rules tab: rules are Logic's, so without that feature no mode does. */
export function rulesOffered(shell: ShellInternals, mode: BuilderMode): boolean {
  return mode.inspector?.rules !== false && shell.featureEnabled("logic");
}

/** The panel to open for the one asked: itself, or the workspace's own when it is left off (none when that is too). */
export function usablePanel(
  shell: ShellInternals,
  panel: DatumBuilderPanel | undefined
): DatumBuilderPanel | undefined {
  if (!panelOff(shell, panel) && !(panel === "fields" && !fieldsOffered(shell))) {
    return panel;
  }
  const fallback = WORKSPACE_DEFAULT_PANEL[shell.workspaceValue];
  return fallback !== undefined && !panelOff(shell, fallback) ? fallback : undefined;
}

/** Whether the strip's item for a shell panel is put away: the panel is left off, or the tab offers no such panel. */
export function stripItemHidden(shell: ShellInternals, panel: ShellPanel): boolean {
  // The palette is opened from Add above the strip (renderAddRail), in every workspace that has one.
  if (panelOff(shell, panel.id) || panel.id === "components") {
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
export function watchFindings(shell: ShellInternals): void {
  const mode = shell.activeMode;
  if (mode !== shell.findingsMode) {
    shell.findingsOff?.();
    shell.findingsMode = mode;
    shell.findingsOff = mode.subscribeFindings?.(() => syncFindings(shell));
  }
  syncFindings(shell);
}

export function syncFindings(shell: ShellInternals): void {
  if (drawnParts(shell).formSettingsEl) {
    shell.formSettingsEl.modeFindings = shell.activeMode.findings?.() ?? [];
    shell.formSettingsEl.modeChoices = shell.activeMode.rootChoices?.() ?? [];
  }
}

/** Whether the mode on the page offers the Form fields panel now (a journey's Step view is up). */
export function fieldsOffered(shell: ShellInternals): boolean {
  return shell.activeMode.formFields?.offered() === true;
}

/**
 * Points the Form fields panel at the mode on the page and hears when the mode's offer changes
 * (the Step view going up or down): the strip's item follows, and an open panel gives way to
 * the workspace's own once it is no longer offered.
 */
export function watchFormFields(shell: ShellInternals): void {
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

export function syncFieldsOffer(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
    return;
  }
  syncStripItems(shell);
  const open = usablePanel(shell, shell.activePanel);
  if (open !== shell.activePanel) {
    setPanel(shell, open);
  }
  syncPhone(shell);
}

export function syncStripItems(shell: ShellInternals): void {
  for (const panel of SHELL_PANELS) {
    const item = shell.rootNode.querySelector<HTMLElement>(`[data-strip] [data-panel="${panel.id}"]`);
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
export function syncFeatures(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
    return;
  }
  const available = shell.availableWorkspaces();
  if (!available.includes(shell.workspaceValue) && available[0]) {
    leaveRemovedWorkspace(shell, available[0]);
  }
  // The way back from a designer must not lead to a workspace the list no longer allows.
  if (!available.includes(shell.lastFormWorkspace)) {
    shell.lastFormWorkspace = "form";
  }
  syncStripItems(shell);
  const open = usablePanel(shell, shell.activePanel);
  if (open !== shell.activePanel) {
    setPanel(shell, open);
  }
  syncFeatureParts(shell);
  shell.applyWorkspace();
  renderAddRail(shell);
}

/** The parts of the bar, the canvas, the inspector and the surfaces that a feature owns; idempotent, so any repaint may call it. */
export function syncFeatureParts(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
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
  syncTestsPanelFeatures(shell);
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
  const rules = rulesOffered(shell, shell.activeMode);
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
export function applyFeatureWords(shell: ShellInternals): void {
  const selector = [...FEATURE_WORD_KEYS].map((key) => `[data-t="${key}"]`).join(", ");
  for (const element of shell.rootNode.querySelectorAll<HTMLElement>(selector)) {
    const text = shell.words.text(textKey(shell, element.dataset.t as BuilderTextKey));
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
export function syncSurfaceFeatures(shell: ShellInternals): void {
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
    shell.logicEl.openableDocuments = {
      pdf: featureOn(shell.featuresValue, "pdf"),
      journeys: featureOn(shell.featuresValue, "journeys")
    };
    // The Tests feature decides whether the surface has a Pinned-by line at all.
    feedTestsPins(shell);
  }
  if (shell.printEl) {
    shell.printEl.testsEnabled = featureOn(shell.featuresValue, "tests");
  }
}
