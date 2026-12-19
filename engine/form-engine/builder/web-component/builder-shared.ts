/**
 * The builder's shared chrome, which the panels, the workspaces and the modes import from here.
 * It lives in the modules under shared/, one per concern: the stylesheets, the drop zones on the
 * canvas, the panels' markup, and the inspector's rows and panel. This module re-exports every
 * name they hold that was importable from here before.
 */
export {
  PANEL_BOX_STYLES,
  FOCUS_AND_SELECT_STYLES,
  SHARED_CONTROL_STYLES,
  SHARED_PATTERN_STYLES,
  TIP_STYLES,
  ICON_BUTTON_STYLES,
  builderTokens,
  CONFIRM_STYLES,
  OPTIONS_EDITOR_STYLES,
  TOOLBAR_STYLES,
  CANVAS_PANEL_STYLES,
  CANVAS_CHROME_STYLES,
  TREE_STYLES,
  INSPECTOR_STUB_STYLES,
  PROPERTIES_STYLES
} from "./shared/styles.js";
export {
  type VerticalRect,
  type InsertionAxis,
  computeInsertionIndex,
  insertionAxisForLayout,
  dropZoneOnPath,
  DRAWN_COMPONENT_SELECTOR,
  drawnComponentId,
  zoneItems,
  zoneAxis,
  markDropZones,
  zoneInsertion,
  placeMarker,
  slotPlaces,
  declaredSlotsByComponent,
  firstInSlots,
  slotEmptyHintsByComponent
} from "./shared/drop-zones.js";
export {
  esc,
  type DeleteConfirmation,
  deleteConfirmHtml,
  type DiscardChangesPromptView,
  discardChangesPromptHtml,
  type UnsavedChangesPromptView,
  unsavedChangesPromptHtml,
  unsavedAnswerOf,
  type OptionsEditorRow,
  optionsRowHasText,
  type OptionsEditorFrame,
  type OptionsEditorKind,
  type OptionsEditorView,
  CHROME_PART_TYPE_LABELS,
  chromePartLabel,
  nextChromePartId,
  chromePartIds,
  createChromePart,
  chromeListAt,
  chromePartAt,
  chromePartPath,
  type OptionsEditorSuggestion,
  type OptionsEditorSuggestionGroup,
  optionsEditorHtml,
  paletteGlyphName,
  paletteIconHtml,
  type PaletteEntry,
  paletteHtml,
  paletteGroupForEntry,
  groupPaletteEntries,
  paletteGroupsHtml
} from "./shared/markup.js";
export {
  idHelpText,
  savedAsHelpText,
  problemDomId,
  type InspectorNoteView,
  type TranslationCoverageEntry,
  translationCoverageOf,
  translationCoverageReader,
  translationPointerHtml,
  inspectorSectionRowsHtml,
  type FormulaFieldView,
  assetChoiceOf,
  FILE_CHOICE_NONE,
  FILE_CHOICE_UPLOAD,
  FILE_CHOICE_CUSTOM,
  type RuleReadsToken,
  type RuleView,
  type RuleHtmlOptions,
  ruleBoxDescription,
  ruleFeedbackHtml,
  ruleFormulaBoxHtml,
  type RulesTabOptions,
  rulesTabHtml,
  ruleFieldOptions
} from "./shared/inspector-fields.js";
export {
  type TreeTabOptions,
  applyTreeIndents,
  treeTabHtml,
  type InspectorTab,
  STYLE_SECTION_IDS,
  hasStyleSections,
  type IdentityPanelOptions,
  identitySectionHtml,
  type JsonEditView,
  type PropertiesPanelOptions,
  type InspectorPart,
  type ModeSettingsGroupView,
  modeSettingsSectionHtml,
  propertiesPanelHtml,
  styleOptionsHtml,
  type InspectorFooterOptions,
  problemCountText,
  problemText,
  inspectorFooterHtml
} from "./shared/properties-panel.js";

/** Re-exported so the panels keep reading it from here with the rest of the shared chrome. */
export { composingKey } from "../composing-key.js";
