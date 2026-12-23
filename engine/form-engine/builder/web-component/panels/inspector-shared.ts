/**
 * What the inspector element and the modules that hold parts of its work (inspector-*.ts) share:
 * the inspector as those modules take it, the working copies a tab keeps for the component it
 * edits, and how a number box's text is read. Kept apart so a module never imports the
 * inspector's own module for a value.
 */
import type { RuleEditorMode } from "../../property-editor/rules-model.js";
import type { RunScope } from "../../../core/expressions/expression.js";
import type { DatumBuilderPropertiesElement } from "./inspector-element.js";

/**
 * The inspector as the modules that hold parts of its work (the formulas, the options dialog, the
 * larger text editor, the JSON view, the problems and the footer, a mode's parts, the Field tab's
 * edits, and the listeners: its keys, clicks and edits) read and write it: its own state and the methods those modules call, each typed as the class declares
 * it. The class hands them itself under this type, so a module reads, writes and calls the
 * inspector's own members just as its methods did. Only those modules take it: it is not part
 * of the inspector's API.
 */
export interface InspectorInternals extends HTMLElement {
  afterPress: DatumBuilderPropertiesElement["afterPress"];
  readonly allHelp: DatumBuilderPropertiesElement["allHelp"];
  answerDiscard: DatumBuilderPropertiesElement["answerDiscard"];
  askDiscard: DatumBuilderPropertiesElement["askDiscard"];
  clearFilter: DatumBuilderPropertiesElement["clearFilter"];
  readonly collapsed: DatumBuilderPropertiesElement["collapsed"];
  readonly collapsedSections: DatumBuilderPropertiesElement["collapsedSections"];
  commitBoxEdit: DatumBuilderPropertiesElement["commitBoxEdit"];
  readonly ctrl: DatumBuilderPropertiesElement["ctrl"];
  deleteHeld: DatumBuilderPropertiesElement["deleteHeld"];
  discardSubjectDraft: DatumBuilderPropertiesElement["discardSubjectDraft"];
  dismissPrompt: DatumBuilderPropertiesElement["dismissPrompt"];
  readonly embedBudget: DatumBuilderPropertiesElement["embedBudget"];
  expressions: DatumBuilderPropertiesElement["expressions"];
  expressionState: DatumBuilderPropertiesElement["expressionState"];
  fileState: DatumBuilderPropertiesElement["fileState"];
  findingFixFocus: DatumBuilderPropertiesElement["findingFixFocus"];
  findMoreOpen: DatumBuilderPropertiesElement["findMoreOpen"];
  findWords: DatumBuilderPropertiesElement["findWords"];
  focusAfterLabel: DatumBuilderPropertiesElement["focusAfterLabel"];
  forgetMarkup: DatumBuilderPropertiesElement["forgetMarkup"];
  forgetWorkingCopies: DatumBuilderPropertiesElement["forgetWorkingCopies"];
  followController: DatumBuilderPropertiesElement["followController"];
  footerDirty: DatumBuilderPropertiesElement["footerDirty"];
  footerRedrawn: DatumBuilderPropertiesElement["footerRedrawn"];
  formulaContextMemo: DatumBuilderPropertiesElement["formulaContextMemo"];
  formulaEditorLoad: DatumBuilderPropertiesElement["formulaEditorLoad"];
  readonly formulaEditors: DatumBuilderPropertiesElement["formulaEditors"];
  readonly formulaFunctionsValue: DatumBuilderPropertiesElement["formulaFunctionsValue"];
  formulaModule: DatumBuilderPropertiesElement["formulaModule"];
  readonly formulaReferenceHref: DatumBuilderPropertiesElement["formulaReferenceHref"];
  readonly findShownValue: DatumBuilderPropertiesElement["findShownValue"];
  goToRule: DatumBuilderPropertiesElement["goToRule"];
  inspectorMenuOpen: DatumBuilderPropertiesElement["inspectorMenuOpen"];
  inspectorMenuItems: DatumBuilderPropertiesElement["inspectorMenuItems"];
  jsonState: DatumBuilderPropertiesElement["jsonState"];
  jsonViewer: DatumBuilderPropertiesElement["jsonViewer"];
  keepComponent: DatumBuilderPropertiesElement["keepComponent"];
  keepEditing: DatumBuilderPropertiesElement["keepEditing"];
  leftBox: DatumBuilderPropertiesElement["leftBox"];
  readonly liveBoxPending: DatumBuilderPropertiesElement["liveBoxPending"];
  liveRulePending: DatumBuilderPropertiesElement["liveRulePending"];
  liveRuleWrite: DatumBuilderPropertiesElement["liveRuleWrite"];
  logicModel: DatumBuilderPropertiesElement["logicModel"];
  logicModelAsked: DatumBuilderPropertiesElement["logicModelAsked"];
  logicModelFailed: DatumBuilderPropertiesElement["logicModelFailed"];
  logicModelReported: DatumBuilderPropertiesElement["logicModelReported"];
  readonly managedSettingsValue: DatumBuilderPropertiesElement["managedSettingsValue"];
  readonly modeActionsValue: DatumBuilderPropertiesElement["modeActionsValue"];
  readonly modeChoicesValue: DatumBuilderPropertiesElement["modeChoicesValue"];
  readonly modeFindingsValue: DatumBuilderPropertiesElement["modeFindingsValue"];
  modelOf: DatumBuilderPropertiesElement["modelOf"];
  noteHelp: DatumBuilderPropertiesElement["noteHelp"];
  noteTabSubject: DatumBuilderPropertiesElement["noteTabSubject"];
  readonly openedSections: DatumBuilderPropertiesElement["openedSections"];
  readonly openValueMaps: DatumBuilderPropertiesElement["openValueMaps"];
  optionsDiscard: DatumBuilderPropertiesElement["optionsDiscard"];
  optionsEditor: DatumBuilderPropertiesElement["optionsEditor"];
  paint: DatumBuilderPropertiesElement["paint"];
  pendingDeleteId: DatumBuilderPropertiesElement["pendingDeleteId"];
  readonly pendingDiscard: DatumBuilderPropertiesElement["pendingDiscard"];
  readonly primaryValue: DatumBuilderPropertiesElement["primaryValue"];
  problemListOpen: DatumBuilderPropertiesElement["problemListOpen"];
  refreshSectionSummary: DatumBuilderPropertiesElement["refreshSectionSummary"];
  resumePaints: DatumBuilderPropertiesElement["resumePaints"];
  revealFoldedSection: DatumBuilderPropertiesElement["revealFoldedSection"];
  readonly root: DatumBuilderPropertiesElement["root"];
  rules: DatumBuilderPropertiesElement["rules"];
  readonly ruleSourceValue: DatumBuilderPropertiesElement["ruleSourceValue"];
  rulesState: DatumBuilderPropertiesElement["rulesState"];
  saveDraft: DatumBuilderPropertiesElement["saveDraft"];
  setAgentTools: DatumBuilderPropertiesElement["setAgentTools"];
  setAllHelp: DatumBuilderPropertiesElement["setAllHelp"];
  setFilterText: DatumBuilderPropertiesElement["setFilterText"];
  setFormulaErrors: DatumBuilderPropertiesElement["setFormulaErrors"];
  setIdentityField: DatumBuilderPropertiesElement["setIdentityField"];
  readonly settingsLabel: DatumBuilderPropertiesElement["settingsLabel"];
  showProblem: DatumBuilderPropertiesElement["showProblem"];
  shownModeSettings: DatumBuilderPropertiesElement["shownModeSettings"];
  subjectHasRules: DatumBuilderPropertiesElement["subjectHasRules"];
  subjectId: DatumBuilderPropertiesElement["subjectId"];
  readonly subjectValue: DatumBuilderPropertiesElement["subjectValue"];
  suspendPaints: DatumBuilderPropertiesElement["suspendPaints"];
  syncInspectorMenu: DatumBuilderPropertiesElement["syncInspectorMenu"];
  tab: DatumBuilderPropertiesElement["tab"];
  tabShown: DatumBuilderPropertiesElement["tabShown"];
  textEditor: DatumBuilderPropertiesElement["textEditor"];
  toggleCollapsed: DatumBuilderPropertiesElement["toggleCollapsed"];
  toggleInspectorMenu: DatumBuilderPropertiesElement["toggleInspectorMenu"];
  toggleSetOnly: DatumBuilderPropertiesElement["toggleSetOnly"];
  readonly words: DatumBuilderPropertiesElement["words"];
  wordsFor: DatumBuilderPropertiesElement["wordsFor"];
  readonly workingController: DatumBuilderPropertiesElement["workingController"];
  writeBoxLive: DatumBuilderPropertiesElement["writeBoxLive"];
  writeStyleLive: DatumBuilderPropertiesElement["writeStyleLive"];
}

/**
 * What a number box drafts: nothing when it is empty or not a finite number. A browser reports ""
 * for a cleared box and for half-typed text ("-", "1e", "1."), and Number("") is 0, which would
 * save a limit of 0 where the author meant none. The live box keeps its text (keepLiveControl).
 */
export function numberBoxValue(text: string): number | undefined {
  if (text.trim() === "") {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Panel-local working state for `expression` property controls, kept per selected component.
 *
 * The parsed expression lives in the controller's draft; JSON mid-keystroke does not parse and
 * so has nowhere to go but here. `texts` is what the box shows while the author types, `errors`
 * why the last keystroke did not reach the draft. Both are dropped when the selection moves
 * on, like the Rules tab's working state below, and with the draft on Discard or Escape, and
 * when an Undo or a Redo changes the component: the box then shows the value as it stands.
 */
export interface ExpressionWorkingState {
  nodeId: string;
  texts: Map<string, string>;
  errors: Map<string, string>;
}

export function emptyExpressionState(nodeId: string): ExpressionWorkingState {
  return { nodeId, texts: new Map(), errors: new Map() };
}

/**
 * Panel-local working state for the Logic tab, kept for one component. The draft holds every
 * rule's text as typed, parseable or not (the draft equals the box, and the
 * controller's `problemsOf` says when it does not parse); what the draft cannot hold stays here
 * (the author's Formula choice over a rule not yet written, a run scope chosen before there is a
 * formula to carry it) and is dropped when the selection moves on.
 */
export interface RulesWorkingState {
  nodeId: string;
  /** Keyed by rule: a `RuleKey`, or a builder mode's own descriptor key. */
  modes: Map<string, RuleEditorMode>;
  /** A run scope chosen while the box is empty, carried into the formula once there is one. */
  runs: Map<string, RunScope>;
  open: Set<string>;
}

export function emptyRulesState(nodeId: string): RulesWorkingState {
  return {
    nodeId,
    modes: new Map(),
    runs: new Map(),
    open: new Set()
  };
}
