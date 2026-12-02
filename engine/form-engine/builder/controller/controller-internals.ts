/**
 * The controller as the modules that hold its checks, drafts, renames and moves read and write it:
 * its own state and the methods those modules call, each typed as the class declares it. The
 * class builds the one object of this shape it hands them; every member reads, writes or calls
 * the controller's own at the moment it is used, so the modules act on the controller as its
 * methods did.
 */
import type { BuilderController } from "./builder-controller.js";

export interface ControllerInternals {
  builderWords: BuilderController["builderWords"];
  checkCssClassesFor: BuilderController["checkCssClassesFor"];
  chosenBindingObject: BuilderController["chosenBindingObject"];
  claimedIdError: BuilderController["claimedIdError"];
  composeInspectorModel: BuilderController["composeInspectorModel"];
  draftProperty: BuilderController["draftProperty"];
  readonly drafts: BuilderController["drafts"];
  drawingNotes: BuilderController["drawingNotes"];
  readonly drawingSource: BuilderController["drawingSource"];
  editedNode: BuilderController["editedNode"];
  readonly editor: BuilderController["editor"];
  getProperty: BuilderController["getProperty"];
  identityProblems: BuilderController["identityProblems"];
  kindsOffered: BuilderController["kindsOffered"];
  readonly notesHook: BuilderController["notesHook"];
  problemCache: BuilderController["problemCache"];
  readonly problemsHook: BuilderController["problemsHook"];
  readonly revision: BuilderController["revision"];
  rootId: BuilderController["rootId"];
  readonly ruleTargetsOption: BuilderController["ruleTargetsOption"];
}
