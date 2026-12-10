/**
 * The properties panel's drafts: an edit held per component until Save, what a Save checks and
 * writes of it, and how a step through the history (an Undo, a Redo) is laid into a draft left
 * open. Kept apart from the controller, which holds the drafts and the history.
 */
import type { ComponentRules, ComponentNode } from "../../core/schema/types.js";
import { readPropertyPath, writePropertyPath } from "../../core/tree/property-path.js";
import { assertSafePropertyPath } from "../../core/tree/prototype-names.js";
import { DATA_KEY_PROPERTY } from "../../core/tree/data-scope.js";
import { CompositeCommand, EditComponentCommand } from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { RenameStep } from "../history/rename-step.js";
import { buildInspectorModel } from "../property-editor/inspector-model.js";
import { validateComponentCssClasses } from "../property-editor/css-classes.js";
import { DraftRulesCommand } from "./controller-commands.js";
import { SCOPE_DATA_PROPERTY, movesData, dataPlaceErrorFor, assertFitsAt } from "./controller-data-paths.js";
import { normalizeFormIdentity } from "./controller-form-settings.js";
import { releaseHeldAction } from "./controller-held-actions.js";
import type { ControllerInternals } from "./controller-internals.js";
import { translationsCommand } from "./controller-languages.js";
import {
  validateId,
  nestingProblemsFor,
  chromeIdProblemsFor,
  pageIdProblemsFor,
  rowBoundProblemsFor,
  ruleProblemsFor,
  hookProblemsFor
} from "./controller-problems.js";
import { isRecord } from "../../core/util/values.js";
import {
  canonicalJson,
  writeRule,
  UNSET_WHEN_EMPTY,
  UNSET_WHEN_DEFAULT,
  removePropertyPathAndPrune
} from "./controller-property-paths.js";
import { renameWith, executeMovingData } from "./controller-renames.js";
import { treeShape } from "./controller-tree-shape.js";
import type { FormIdentity, BuilderRootSetting } from "./controller-types.js";
import { gridColumnFoldFor } from "./controller-writes.js";
import { sweepConfigurationTexts, type RenamedTextId } from "./translation-rules.js";

/**
 * Uncommitted properties-panel edits for one component. The panel writes here on every
 * keystroke and the canvas previews from it, but nothing reaches the tree — or the undo
 * history — until {@link BuilderController.commitDraft}. That is what makes Save / Cancel mean
 * something: Cancel throws the draft away and the tree was never touched.
 *
 * Drafts are held per component rather than one-at-a-time, so selecting another field to check
 * its id and coming back does not silently discard what was typed.
 */
export interface ComponentDraft {
  /** Pending id. Applied by {@link BuilderController.commitDraft} through `renameId`. */
  id: string;
  configuration: unknown;
  rules: ComponentRules | undefined;
  /** Only on the form root's draft: the pending {@link FormIdentity}. */
  identity?: FormIdentity | undefined;
  /** Only on the form root's draft: the pending {@link BuilderRootSetting} values, by setting id. */
  settings?: Map<string, { setting: BuilderRootSetting; value: string }>;
}

/**
 * `draft` with every path that differs between `before` and `after` set to `after`'s value
 * (removed where `after` has none), its other paths left as they are: a step through the
 * history re-set into an open draft. Objects are followed key by key; anything else (an
 * array, a text) is one value. `undefined` when nothing is left where `after` has nothing.
 * With `keepEdited`, a path where the draft no longer holds `before`'s value is the author's
 * own pending edit, and stays as they left it.
 */
export function restoreTouchedPaths(draft: unknown, before: unknown, after: unknown, keepEdited = false): unknown {
  if (canonicalJson(before) === canonicalJson(after)) {
    return draft;
  }
  const from = before ?? {};
  const to = after ?? {};
  if (isRecord(from) && isRecord(to) && isRecord(draft)) {
    const out: Record<string, unknown> = { ...draft };
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const value = restoreTouchedPaths(draft[key], from[key], to[key], keepEdited);
      if (value === undefined) {
        delete out[key];
      } else {
        out[key] = value;
      }
    }
    return after === undefined && Object.keys(out).length === 0 ? undefined : out;
  }
  if (keepEdited && canonicalJson(draft) !== canonicalJson(before)) {
    return draft;
  }
  return after === undefined ? undefined : structuredClone(after);
}

/** Creates the draft for `componentId` from its committed state, if there isn't one yet. */
export function ensureDraft(controller: ControllerInternals, componentId: string): ComponentDraft | undefined {
  const existing = controller.drafts.get(componentId);
  if (existing) {
    return existing;
  }
  const node = controller.editor.componentTree().find(componentId);
  if (!node) {
    return undefined;
  }
  const draft: ComponentDraft = {
    id: node.id,
    configuration: structuredClone(node.configuration ?? {}),
    rules: node.rules ? structuredClone(node.rules) : undefined
  };
  if (componentId === controller.rootId()) {
    // The root's draft also carries the definition's identity, so the Form panel's Save /
    // Cancel covers it alongside the root's own properties.
    draft.identity = controller.identityValue ? { ...controller.identityValue } : undefined;
  }
  controller.drafts.set(componentId, draft);
  return draft;
}

/**
 * Whether `componentId` has edits waiting to be saved — or, with no id, whether *any*
 * component has. The panels each ask about their own subject; a host asking
 * "is anything unsaved here" means the whole builder, which is both panels and any draft
 * left open on a component neither is showing.
 */
export function hasPendingChanges(controller: ControllerInternals, componentId?: string): boolean {
  if (componentId === undefined) {
    for (const id of controller.drafts.keys()) {
      if (controller.hasPendingChanges(id)) {
        return true;
      }
    }
    return false;
  }
  const draft = controller.drafts.get(componentId);
  const node = controller.editor.componentTree().find(componentId);
  if (!draft || !node) {
    return false;
  }
  return (
    draft.id !== node.id ||
    canonicalJson(draft.configuration ?? {}) !== canonicalJson(node.configuration ?? {}) ||
    canonicalJson(draft.rules ?? null) !== canonicalJson(node.rules ?? null) ||
    (componentId === controller.rootId() &&
      JSON.stringify(draft.identity ?? null) !== JSON.stringify(controller.identityValue ?? null)) ||
    (componentId === controller.rootId() && changedRootSettings(controller, draft).length > 0)
  );
}

/** The drafted {@link BuilderRootSetting} values that differ from what their owners hold now. */
export function changedRootSettings(
  controller: ControllerInternals,
  draft: ComponentDraft
): Array<{ setting: BuilderRootSetting; value: string }> {
  return [...(draft.settings?.values() ?? [])].filter((entry) => entry.value !== entry.setting.get());
}

/**
 * Buffers a configuration edit. Nothing reaches the tree until {@link commitDraft}. `live`
 * marks a write made under a control still being typed into (see {@link setDraftRules}).
 */
export function setDraftProperty(
  controller: ControllerInternals,
  componentId: string,
  propertyPath: string,
  value: unknown,
  meta: { live?: boolean } = {}
): void {
  assertSafePropertyPath(propertyPath);
  assertFitsAt(controller, componentId, propertyPath.split(".").length, value, `The value for "${propertyPath}"`);
  const draft = ensureDraft(controller, componentId);
  if (!draft) {
    return;
  }
  if (!isRecord(draft.configuration)) {
    draft.configuration = {};
  }
  // Back to what the form holds — the saved value, or, where the form sets nothing, what the
  // panel shows for that (the field's declared default, a blank box, an unticked switch) — is
  // no edit at all: ticking a box and unticking it again leaves nothing to apply.
  const committedNode = controller.editor.componentTree().find(componentId);
  const committed = readPropertyPath(committedNode?.configuration, propertyPath);
  const unchanged =
    committed !== undefined
      ? canonicalJson(value) === canonicalJson(committed)
      : committedNode !== undefined && showsAsUnset(controller, committedNode, propertyPath, value);
  if (unchanged && committed !== undefined) {
    writePropertyPath(draft.configuration as Record<string, unknown>, propertyPath, structuredClone(committed));
  } else if (
    unchanged ||
    (value === "" && UNSET_WHEN_EMPTY.has(propertyPath)) ||
    (Object.prototype.hasOwnProperty.call(UNSET_WHEN_DEFAULT, propertyPath) &&
      value === UNSET_WHEN_DEFAULT[propertyPath]!(draft.configuration))
  ) {
    removePropertyPathAndPrune(
      draft.configuration as Record<string, unknown>,
      propertyPath,
      committedNode?.configuration
    );
  } else {
    // A copy: the caller editing its object later never changes what Save commits.
    writePropertyPath(draft.configuration as Record<string, unknown>, propertyPath, structuredClone(value));
  }
  if (propertyPath === "cssClass") {
    // Checked while typing, like a pending id — the author sees a malformed token or an
    // undeclared class the moment it is typed rather than discovering it later.
    const check = validateComponentCssClasses(value, controller.cssClassNames(), controller.builderWords());
    controller.cssClassError = check.error;
    controller.cssClassWarning = check.warning;
  }
  if (propertyPath === DATA_KEY_PROPERTY || propertyPath === SCOPE_DATA_PROPERTY) {
    // Checked while typing too: the author learns the key clashes before Save refuses it.
    controller.dataKeyError = dataPlaceErrorFor(controller, componentId);
  }
  controller.emitChange("edit", meta);
}

/**
 * Whether `value` is what the panel shows for `propertyPath` while the node sets nothing there:
 * its field's declared default when it has one, else a blank — nothing, an empty box, an
 * unticked switch.
 */
export function showsAsUnset(
  controller: ControllerInternals,
  node: ComponentNode,
  propertyPath: string,
  value: unknown
): boolean {
  const blank = value === undefined || value === null || value === "" || value === false;
  const field = buildInspectorModel(
    node,
    controller.capabilitiesFor(node.type),
    controller.componentEditorFor(node.type),
    controller.locale,
    {}
  )
    .sections.flatMap((section) => section.fields)
    .find((entry) => entry.propertyPath === propertyPath);
  const shown = field?.value;
  return shown === undefined || shown === null || shown === "" ? blank : canonicalJson(value) === canonicalJson(shown);
}

/**
 * Writes the draft to the tree as a single undoable edit, then clears it. Refuses — leaving
 * the draft intact so nothing is lost — when the pending id is not usable.
 */
export function commitDraft(
  controller: ControllerInternals,
  componentId: string | undefined = controller.selectedId
): boolean {
  if (!componentId) {
    return false;
  }
  const draft = controller.drafts.get(componentId);
  if (!draft) {
    return true;
  }
  if (!controller.hasPendingChanges(componentId)) {
    // Nothing actually differs — opening a draft must not cost an undo entry.
    controller.drafts.delete(componentId);
    controller.idError = undefined;
    return true;
  }
  const nextId = draft.id.trim();
  const idError = validateId(controller, componentId, nextId);
  if (idError) {
    controller.idError = idError;
    controller.emitChange("edit");
    return false;
  }
  // Only a malformed token refuses the save (same shape as a bad id — the draft stays, so
  // nothing typed is lost). An undeclared class is a warning: it commits, and the note
  // stays visible so the author knows this binding may give it no meaning.
  const cssClassCheck = controller.checkCssClassesFor(componentId);
  controller.cssClassError = cssClassCheck.error;
  controller.cssClassWarning = cssClassCheck.warning;
  if (cssClassCheck.error) {
    controller.emitChange("edit");
    return false;
  }
  const dataKeyError = dataPlaceErrorFor(controller, componentId);
  controller.dataKeyError = dataKeyError;
  if (dataKeyError) {
    controller.emitChange("edit");
    return false;
  }
  // An identity the kernel would refuse on the way back in: the draft stays, the panel says which box.
  if (componentId === controller.rootId() && Object.keys(controller.identityProblems()).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // The tree owner's own checks, on what this draft changes — this is also the
  // path of the unsaved-changes prompt's Save, which no panel stands in front of.
  if (hookProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // A data grid's row bounds the form would not use as typed: refused like any
  // problem under a box, so the panel's Save and the unsaved-changes prompt's agree.
  if (rowBoundProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // A rule whose formula does not parse: the draft holds the box's text as typed,
  // so saving it would store a rule the engine cannot read. The panel leads to the box.
  if (ruleProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // A header or footer part id the other region already uses: a part's translations are
  // keyed by its id, so two parts could not be worded apart.
  if (chromeIdProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // A page id no translation could be keyed by.
  if (pageIdProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }
  // A setting or rule that fit where it was typed, but not where a move has since put the
  // component: saved, the form could not be opened again.
  if (nestingProblemsFor(controller, componentId).length > 0) {
    controller.emitChange("edit");
    return false;
  }

  // The languages are not the draft's: the Languages workspace's actions and
  // `setLocalization` write them straight to the committed value, each a step of its own,
  // so a Save has none to commit and none to take translations away with.
  const isRoot = componentId === controller.rootId();
  const nextConfiguration = (() => {
    const edited = controller.normalizeCommitHook ? controller.editedNode(componentId) : undefined;
    return (
      (edited &&
        controller.normalizeCommitHook?.(
          { ...edited, configuration: draft.configuration },
          controller.editor.snapshot()
        )) ??
      draft.configuration
    );
  })();

  // An identity-only save must not spend an undo entry on an identical tree edit; the
  // command runs only when the node itself actually changed. Compared by what it means, as
  // {@link hasPendingChanges} compares: keys in another order (the Frame set to Not set and
  // back puts `frame` after `header`) are no change.
  const node = controller.editor.componentTree().find(componentId);
  const treeChanged =
    canonicalJson(nextConfiguration ?? {}) !== canonicalJson(node?.configuration ?? {}) ||
    canonicalJson(draft.rules ?? null) !== canonicalJson(node?.rules ?? null);
  // What the edit takes from the map: the options, messages, tabs and header/footer parts it
  // deletes (the entries of a retyped option move with it).
  let translations = controller.translationsValue ?? {};
  const renamedTexts: RenamedTextId[] = [];
  if (treeChanged) {
    translations = sweepConfigurationTexts(
      translations,
      componentId,
      isRoot,
      node?.configuration,
      nextConfiguration,
      renamedTexts
    );
  }
  const translationsStep = translationsCommand(controller, controller.translationsValue, translations);
  let edit: BuilderCommand | undefined;
  let moved: RenameStep | undefined;
  if (treeChanged || translationsStep) {
    const commands: BuilderCommand[] = [];
    if (treeChanged) {
      commands.push(
        new EditComponentCommand(controller.editor.componentTree(), componentId, nextConfiguration, draft.rules)
      );
      // A grid whose column count shrank takes the orphaned columns' children with it, in
      // the same undo entry — to the author that is one edit.
      const fold = gridColumnFoldFor(controller, componentId, nextConfiguration);
      if (fold) {
        commands.push(fold);
      }
    }
    // The translations the edit takes away ride the same entry: one Save, one undo, every
    // translation back.
    if (translationsStep) {
      commands.push(translationsStep);
    }
    const [first] = commands;
    edit = commands.length === 1 && first ? first : new CompositeCommand(first?.id ?? "EDIT_COMPONENT", commands);
    // Saved with a new id, the edit is the first part of the rename's entry: one Save, one Undo.
    if (nextId === componentId) {
      moved =
        treeChanged && movesData(node?.configuration, nextConfiguration)
          ? executeMovingData(controller, edit)
          : (controller.editor.execute(edit), undefined);
    }
    controller.announceRenames(renamedTexts);
  }
  if (componentId === controller.rootId()) {
    // The identity: a box left blank keeps what was committed, so a Save can never strip
    // the form of its id or a version.
    if (controller.identityValue) {
      controller.identityValue = normalizeFormIdentity(draft.identity ?? controller.identityValue, {
        fallback: controller.identityValue
      });
    }
  }
  // A setting something beside the tree owns goes to its owner, which reports it its own way.
  const settings = changedRootSettings(controller, draft);
  controller.drafts.delete(componentId);
  for (const { setting, value } of settings) {
    setting.set(value);
  }
  releaseHeldAction(controller, componentId);
  if (nextId !== componentId) {
    // `renameId` re-seats the node and moves the selection; it emits its own change.
    if (!renameWith(controller, componentId, nextId, edit, nextConfiguration)) {
      if (edit) {
        controller.editor.execute(edit);
      }
      // The rename was refused: the draft stays with its pending id, so nothing typed is lost
      // and the id box still says why (its other edits are saved and match the tree now).
      const kept =
        controller.idError !== undefined && controller.editor.componentTree().find(componentId) !== undefined;
      if (kept) {
        controller.drafts.set(componentId, draft);
      }
      if (edit || kept) {
        controller.emitChange("edit");
      }
    }
    return controller.idError === undefined;
  }
  controller.idError = undefined;
  if (moved) {
    moved.join(() => controller.emitChange("edit"));
  } else {
    controller.emitChange("edit");
  }
  return true;
}

/**
 * Each edit of a direct write (a setting, or a rule with `target: "rules"`) written into its
 * component's open draft too, so the draft's Save never writes back what it was opened over and
 * the canvas preview does not fall behind the tree. Whether any edit had a draft open.
 */
export function keepDraftsInStep(
  controller: ControllerInternals,
  edits: ReadonlyArray<{
    componentId: string;
    propertyPath: string;
    value: unknown;
    target?: "rules" | "children" | undefined;
  }>
): boolean {
  let kept = false;
  for (const edit of edits) {
    const draft = controller.drafts.get(edit.componentId);
    if (!draft || edit.target === "children") {
      continue;
    }
    kept = true;
    if (edit.target === "rules") {
      const rules = isRecord(draft.rules) ? { ...(draft.rules as Record<string, unknown>) } : {};
      // A copy, as for a setting below.
      writeRule(rules, edit.propertyPath, structuredClone(edit.value));
      draft.rules = Object.keys(rules).length > 0 ? (rules as ComponentRules) : undefined;
    } else {
      if (!isRecord(draft.configuration)) {
        draft.configuration = {};
      }
      // A copy: the caller editing its object later never changes what Save commits.
      writePropertyPath(draft.configuration as Record<string, unknown>, edit.propertyPath, structuredClone(edit.value));
    }
  }
  return kept;
}

/**
 * Each open draft's rules as `rewrite` leaves them, as one command for the step being made
 * ({@link DraftRulesCommand}); `undefined` when it leaves every draft's rules as they are.
 */
export function draftRulesCommand(
  controller: ControllerInternals,
  rewrite: (componentId: string, rules: ComponentRules) => ComponentRules | undefined
): DraftRulesCommand | undefined {
  const changes: { id: string; before: ComponentRules | undefined; after: ComponentRules | undefined }[] = [];
  for (const [id, draft] of controller.drafts) {
    if (!isRecord(draft.rules)) {
      continue;
    }
    const after = rewrite(id, draft.rules);
    if (canonicalJson(after ?? null) !== canonicalJson(draft.rules)) {
      changes.push({ id, before: structuredClone(draft.rules), after: structuredClone(after) });
    }
  }
  return changes.length > 0 ? new DraftRulesCommand(controller.drafts, changes) : undefined;
}

/**
 * One step through the history. A step that cannot be taken — the tree no longer holds what
 * it recorded — is never thrown at the bar's Undo or Redo: the tree stays as it was, the steps
 * beyond it go with it (`CommandHistory.undo`), and {@link dropError} says so on the canvas.
 * Drafts of components the step took away go with them.
 */
export function stepThroughHistory(controller: ControllerInternals, step: () => void, taken: "undo" | "redo"): void {
  controller.stepping = true;
  // What each open draft's component looks like before the step (a copy: a command may edit
  // the node in place), and the tree's shape. A step that changes the component must not
  // leave the draft's stale copy for a later Save to write over what undo or redo just
  // restored. A step that only changed its properties re-sets the paths it
  // touched into the draft, which keeps the rest of what the author has pending (an options
  // dialog's Apply undone under an open label edit); any other change discards it.
  const before = new Map<string, ComponentNode>();
  for (const id of controller.drafts.keys()) {
    const node = controller.editor.componentTree().find(id);
    if (node) {
      const { children: _children, ...own } = node;
      before.set(id, structuredClone(own));
    }
  }
  const shapeBefore = before.size > 0 ? treeShape(controller.editor.componentTree().getRoot()) : "";
  controller.historyStepToAnnounce = taken;
  controller.redoneStep = undefined;
  try {
    try {
      step();
      controller.dropError = undefined;
    } catch (error) {
      const words = controller.builderWords();
      controller.dropError =
        error instanceof Error
          ? words.text(`controller.${taken}FailedWhy`, { reason: error.message })
          : words.text(`controller.${taken}Failed`);
      controller.failedStepError = controller.dropError;
    }
    const structural = before.size > 0 && treeShape(controller.editor.componentTree().getRoot()) !== shapeBefore;
    for (const [id, draft] of controller.drafts) {
      const node = controller.editor.componentTree().find(id);
      const was = before.get(id);
      if (node && was && ownSignature(controller, node) === ownSignature(controller, was)) {
        continue;
      }
      // A step that changes the tree's shape (a rename, a removal) changes another component only
      // in its rules, as it follows the id or clears the references to it: that component's
      // draft is re-set like any other step's, so the author's pending edits stay.
      const rulesOnly =
        node !== undefined &&
        was !== undefined &&
        ownSignature(controller, node, "rules") === ownSignature(controller, was, "rules");
      if (!node || !was || (structural && !rulesOnly) || !restoreIntoDraft(controller, id, draft, was, node)) {
        controller.drafts.delete(id);
        // A prompt asking about that draft would ask about nothing; it goes with it, and so
        // does the action it held (a forced change never leaves a prompt stranded).
        releaseHeldAction(controller, id);
      }
    }
    controller.reconcileSelection();
    // A rename or a move of data made again takes its follow-ups as at its first run: one
    // dropped while it was undone joins it on this change.
    if (controller.redoneStep !== undefined) {
      controller.openRename = controller.redoneStep;
      controller.redoneStep = undefined;
    }
    controller.emitChange("edit");
  } finally {
    controller.stepping = false;
  }
}

/** A node's own content, children (and `without`) left out: what a draft of it edits. */
export function ownSignature(
  controller: ControllerInternals,
  node: ComponentNode,
  without?: keyof ComponentNode
): string {
  return JSON.stringify({ ...node, children: undefined, ...(without ? { [without]: undefined } : {}) });
}

/**
 * After a step that changed only `was`'s configuration or rules into `now`'s (same id, type and
 * everything else), writes each path the step touched into `draft` as the tree holds it now,
 * so the draft's own pending edits elsewhere survive while undo's restored values are
 * what both the tree and the draft hold. `false` when the step changed more than that, or
 * when nothing is left pending: the caller discards the draft (and any prompt held on it) then.
 */
export function restoreIntoDraft(
  controller: ControllerInternals,
  id: string,
  draft: ComponentDraft,
  was: ComponentNode,
  now: ComponentNode
): boolean {
  const rest = (node: ComponentNode): string =>
    JSON.stringify({ ...node, configuration: undefined, rules: undefined, children: undefined });
  if (rest(was) !== rest(now)) {
    return false;
  }
  draft.configuration =
    restoreTouchedPaths(
      isRecord(draft.configuration) ? draft.configuration : {},
      was.configuration,
      now.configuration
    ) ?? {};
  // A rule the author edited in the draft keeps their text: the step's own rewrite of the
  // drafts' rules (a rename followed, a removal's references) has already been taken back or
  // made again on it, and the tree's copy of the rule would lose what they added.
  const rules = restoreTouchedPaths(draft.rules ?? {}, was.rules, now.rules, true);
  draft.rules = isRecord(rules) && Object.keys(rules).length > 0 ? (rules as ComponentRules) : undefined;
  return controller.hasPendingChanges(id);
}
