/**
 * The controller as the modules that hold its checks, drafts, renames and moves read and write it:
 * its own state and the methods those modules call, each typed as the class declares it. The
 * class builds the one object of this shape it hands them; every member reads, writes or calls
 * the controller's own at the moment it is used, so the modules act on the controller as its
 * methods did.
 */
import type { BuilderController } from "./builder-controller.js";

export interface ControllerInternals {
  announceRenames: BuilderController["announceRenames"];
  builderWords: BuilderController["builderWords"];
  capabilitiesFor: BuilderController["capabilitiesFor"];
  checkCssClassesFor: BuilderController["checkCssClassesFor"];
  chosenBindingObject: BuilderController["chosenBindingObject"];
  claimedIdError: BuilderController["claimedIdError"];
  componentEditorFor: BuilderController["componentEditorFor"];
  composeInspectorModel: BuilderController["composeInspectorModel"];
  cssClassError: BuilderController["cssClassError"];
  cssClassNames: BuilderController["cssClassNames"];
  cssClassWarning: BuilderController["cssClassWarning"];
  dataKeyError: BuilderController["dataKeyError"];
  dataMovedToAnnounce: BuilderController["dataMovedToAnnounce"];
  draftProperty: BuilderController["draftProperty"];
  readonly drafts: BuilderController["drafts"];
  drawingNotes: BuilderController["drawingNotes"];
  readonly drawingSource: BuilderController["drawingSource"];
  dropError: BuilderController["dropError"];
  editedNode: BuilderController["editedNode"];
  readonly editor: BuilderController["editor"];
  emit: BuilderController["emit"];
  emitChange: BuilderController["emitChange"];
  getProperty: BuilderController["getProperty"];
  gridColumnFoldFor: BuilderController["gridColumnFoldFor"];
  hasPendingChanges: BuilderController["hasPendingChanges"];
  historyStepToAnnounce: BuilderController["historyStepToAnnounce"];
  identityProblems: BuilderController["identityProblems"];
  identityValue: BuilderController["identityValue"];
  idError: BuilderController["idError"];
  kindsOffered: BuilderController["kindsOffered"];
  lateJoin: BuilderController["lateJoin"];
  readonly locale: BuilderController["locale"];
  readonly normalizeCommitHook: BuilderController["normalizeCommitHook"];
  readonly notesHook: BuilderController["notesHook"];
  openRename: BuilderController["openRename"];
  problemCache: BuilderController["problemCache"];
  readonly problemsHook: BuilderController["problemsHook"];
  readonly recentSteps: BuilderController["recentSteps"];
  reconcileSelection: BuilderController["reconcileSelection"];
  redoneStep: BuilderController["redoneStep"];
  releaseHeldAction: BuilderController["releaseHeldAction"];
  renamedIdsToAnnounce: BuilderController["renamedIdsToAnnounce"];
  renamedToAnnounce: BuilderController["renamedToAnnounce"];
  readonly renameFollowsRulesOption: BuilderController["renameFollowsRulesOption"];
  renameNotesValue: BuilderController["renameNotesValue"];
  renameSteppedToAnnounce: BuilderController["renameSteppedToAnnounce"];
  readonly revision: BuilderController["revision"];
  rootId: BuilderController["rootId"];
  readonly ruleTargetsOption: BuilderController["ruleTargetsOption"];
  selectedId: BuilderController["selectedId"];
  stepping: BuilderController["stepping"];
  translationsCommand: BuilderController["translationsCommand"];
  readonly translationsValue: BuilderController["translationsValue"];
}
