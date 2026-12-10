/**
 * The controller as the modules that hold parts of its work (its Save checks, drafts, renames,
 * languages, writes, inserts, removals, drops and the rest) read and write it: its own state and
 * the methods those modules call, each typed as the class declares it. The class hands them
 * itself under this type, so a module reads, writes and calls the controller's own members just
 * as its methods did. Only those modules take it: it is not part of the controller's API.
 */
import type { BuilderController } from "./builder-controller.js";

export interface ControllerInternals {
  allNodeIds: BuilderController["allNodeIds"];
  announceRenames: BuilderController["announceRenames"];
  builderWords: BuilderController["builderWords"];
  canvasRootId: BuilderController["canvasRootId"];
  readonly canvasViewHook: BuilderController["canvasViewHook"];
  capabilitiesFor: BuilderController["capabilitiesFor"];
  checkCssClassesFor: BuilderController["checkCssClassesFor"];
  chosenBindingObject: BuilderController["chosenBindingObject"];
  claimedIdError: BuilderController["claimedIdError"];
  reservedIdError: BuilderController["reservedIdError"];
  readonly definitionBudget: BuilderController["definitionBudget"];
  claimedIds: BuilderController["claimedIds"];
  readonly claimedIdsHook: BuilderController["claimedIdsHook"];
  commitDraft: BuilderController["commitDraft"];
  componentEditorFor: BuilderController["componentEditorFor"];
  readonly componentRegistry: BuilderController["componentRegistry"];
  composeInspectorModel: BuilderController["composeInspectorModel"];
  readonly copiedHook: BuilderController["copiedHook"];
  cssClassError: BuilderController["cssClassError"];
  cssClassNames: BuilderController["cssClassNames"];
  cssClassWarning: BuilderController["cssClassWarning"];
  dataKeyError: BuilderController["dataKeyError"];
  dataMovedToAnnounce: BuilderController["dataMovedToAnnounce"];
  dependentsSource: BuilderController["dependentsSource"];
  discardDraft: BuilderController["discardDraft"];
  draftProperty: BuilderController["draftProperty"];
  readonly drafts: BuilderController["drafts"];
  readonly dragSource: BuilderController["dragSource"];
  drawingNotes: BuilderController["drawingNotes"];
  readonly drawingSource: BuilderController["drawingSource"];
  dropError: BuilderController["dropError"];
  editedNode: BuilderController["editedNode"];
  readonly editor: BuilderController["editor"];
  emit: BuilderController["emit"];
  emitChange: BuilderController["emitChange"];
  executeJoining: BuilderController["executeJoining"];
  failedStepError: BuilderController["failedStepError"];
  getProperty: BuilderController["getProperty"];
  hasPendingChanges: BuilderController["hasPendingChanges"];
  heldAction: BuilderController["heldAction"];
  historyStepToAnnounce: BuilderController["historyStepToAnnounce"];
  identityProblems: BuilderController["identityProblems"];
  identityValue: BuilderController["identityValue"];
  idError: BuilderController["idError"];
  readonly isFixedComponent: BuilderController["isFixedComponent"];
  isFixedNode: BuilderController["isFixedNode"];
  kindsOffered: BuilderController["kindsOffered"];
  labelSources: BuilderController["labelSources"];
  lateJoin: BuilderController["lateJoin"];
  readonly leaveGuard: BuilderController["leaveGuard"];
  locale: BuilderController["locale"];
  readonly localeBaseline: BuilderController["localeBaseline"];
  readonly localeLineage: BuilderController["localeLineage"];
  localizationValue: BuilderController["localizationValue"];
  markLocalesSaved: BuilderController["markLocalesSaved"];
  move: BuilderController["move"];
  newNodeForType: BuilderController["newNodeForType"];
  readonly nodeLabeler: BuilderController["nodeLabeler"];
  readonly normalizeCommitHook: BuilderController["normalizeCommitHook"];
  readonly notesHook: BuilderController["notesHook"];
  openRename: BuilderController["openRename"];
  readonly outsideDocuments: BuilderController["outsideDocuments"];
  parentOf: BuilderController["parentOf"];
  problemCache: BuilderController["problemCache"];
  readonly problemsHook: BuilderController["problemsHook"];
  readonly recentSteps: BuilderController["recentSteps"];
  reconcileSelection: BuilderController["reconcileSelection"];
  redoneStep: BuilderController["redoneStep"];
  refreshCssClassChecks: BuilderController["refreshCssClassChecks"];
  remove: BuilderController["remove"];
  renamedIdsToAnnounce: BuilderController["renamedIdsToAnnounce"];
  renamedToAnnounce: BuilderController["renamedToAnnounce"];
  readonly renameFollowsRulesOption: BuilderController["renameFollowsRulesOption"];
  renameNotesValue: BuilderController["renameNotesValue"];
  renameSteppedToAnnounce: BuilderController["renameSteppedToAnnounce"];
  readonly reservedIdsHook: BuilderController["reservedIdsHook"];
  readonly resolver: BuilderController["resolver"];
  readonly revision: BuilderController["revision"];
  rewriteTranslations: BuilderController["rewriteTranslations"];
  rootId: BuilderController["rootId"];
  readonly ruleTargetsOption: BuilderController["ruleTargetsOption"];
  selectedId: BuilderController["selectedId"];
  setLocalization: BuilderController["setLocalization"];
  slotChildCount: BuilderController["slotChildCount"];
  readonly stackedLeaveGuards: BuilderController["stackedLeaveGuards"];
  stepping: BuilderController["stepping"];
  translatableTexts: BuilderController["translatableTexts"];
  translationCatalog: BuilderController["translationCatalog"];
  translationsValue: BuilderController["translationsValue"];
  readonly types: BuilderController["types"];
}
