/**
 * Writes straight to the tree, past the drafts: one property, a batch of properties, rules and
 * children, and a write that makes no step of its own. Each is measured against the limits and
 * the data places before it is made. Kept apart from the controller, which holds the tree and
 * the drafts these keep in step.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import { writePropertyPath } from "../../core/tree/property-path.js";
import { assertSafePropertyPath, isPrototypeName } from "../../core/tree/prototype-names.js";
import { GRID_COMPONENT_TYPE, foldGridChildrenIntoColumns, gridColumnSlotIds } from "../../core/schema/grid.js";
import {
  CompositeCommand,
  ReplaceChildrenCommand,
  SetPropertyCommand,
  SetRulesCommand
} from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { replaceScratchConfiguration, movesData, assertFitsAt, dataPathProblemAfter } from "./controller-data-paths.js";
import { keepDraftsInStep } from "./controller-drafts.js";
import type { ControllerInternals } from "./controller-internals.js";
import { translationsCommand } from "./controller-languages.js";
import { refuseReservedPageId, refuseRepeatedChromeId } from "./controller-problems.js";
import { canonicalJson, isPlainObject, writeRule } from "./controller-property-paths.js";
import { executeMovingData } from "./controller-renames.js";
import { componentDepthProblem } from "./controller-tree-shape.js";
import { sweepConfigurationTexts, type RenamedTextId } from "./translation-rules.js";

/**
 * The re-filing a grid needs once `nextConfiguration` is its configuration: children in a
 * column it will no longer declare move into its last column (see
 * `foldGridChildrenIntoColumns`), so reducing the count never loses a field. `undefined`
 * for any other component, or when every child already sits in a declared column.
 */
export function gridColumnFoldFor(
  controller: ControllerInternals,
  componentId: string,
  nextConfiguration: unknown
): ReplaceChildrenCommand | undefined {
  const tree = controller.editor.componentTree();
  const node = tree.find(componentId);
  if (node?.type !== GRID_COMPONENT_TYPE) {
    return undefined;
  }
  const folded = foldGridChildrenIntoColumns(node.children, gridColumnSlotIds(nextConfiguration));
  return folded ? new ReplaceChildrenCommand(tree, componentId, folded) : undefined;
}

/**
 * Writes rules straight to the tree (one undo entry; none for the rules it has). The Rules tab goes through
 * {@link setDraftRules} instead; this is the direct path for a host driving the builder.
 */
export function setRules(
  controller: ControllerInternals,
  componentId: string,
  rules: ComponentRules | undefined
): void {
  assertFitsAt(controller, componentId, 0, rules, "The rules");
  // Rules the component already has are no edit: no undo entry for the author to step through.
  // A rules object with no rule in it (none, or only `undefined` ones) is no rules at all.
  const next = rules && Object.values(rules).some((rule) => rule !== undefined) ? rules : undefined;
  const node = controller.editor.componentTree().find(componentId);
  const same = node !== undefined && canonicalJson(next ?? null) === canonicalJson(node.rules ?? null);
  if (!same) {
    controller.editor.setRules(componentId, next);
  }
  // An open draft is kept in step, as {@link setProperty} keeps it, even by rules the tree
  // already has: its Save would otherwise write the rules it was opened over straight back.
  const draft = controller.drafts.get(componentId);
  if (draft) {
    draft.rules = next && structuredClone(next);
  } else if (same) {
    return;
  }
  controller.emitChange("edit");
}

/**
 * Writes a configuration value straight to the tree (one undo entry per call; none for the
 * value it has). The properties panel goes through {@link setDraftProperty} instead; this
 * stays the direct path for a host driving the builder programmatically. An open draft is
 * kept in step so the canvas preview does not fall behind the tree.
 */
export function setProperty(
  controller: ControllerInternals,
  componentId: string,
  propertyPath: string,
  value: unknown
): void {
  assertSafePropertyPath(propertyPath);
  const tree = controller.editor.componentTree();
  const node = tree.find(componentId);
  if (!node) {
    throw new Error(`Component not found: ${componentId}`);
  }
  assertFitsAt(controller, componentId, propertyPath.split(".").length, value, `The value for "${propertyPath}"`);
  const set = new SetPropertyCommand(tree, componentId, propertyPath, value);
  // What the configuration will be once `set` runs — a grid's column fold is decided from
  // it, and joins the same undo entry (see commitDraft).
  const nextConfiguration: Record<string, unknown> = isPlainObject(node.configuration)
    ? structuredClone(node.configuration)
    : {};
  writePropertyPath(nextConfiguration, propertyPath, value);
  // A value the component already has is no edit: no undo entry for the author to step through.
  // An open draft is still kept in step, as by any other write.
  if (canonicalJson(nextConfiguration) === canonicalJson(node.configuration ?? {})) {
    if (keepDraftsInStep(controller, [{ componentId, propertyPath, value }])) {
      controller.idError = undefined;
      controller.refreshCssClassChecks();
      controller.emitChange("edit");
    }
    return;
  }
  refuseRepeatedChromeId(controller, componentId, node.configuration, nextConfiguration);
  refuseReservedPageId(controller, node.configuration, nextConfiguration);
  const fold = gridColumnFoldFor(controller, componentId, nextConfiguration);
  // An option, message, tab or part this write deletes takes its translations with it, in the same entry.
  const renamedTexts: RenamedTextId[] = [];
  const swept = translationsCommand(
    controller,
    controller.translationsValue,
    sweepConfigurationTexts(
      controller.translationsValue ?? {},
      componentId,
      componentId === controller.rootId(),
      node.configuration,
      nextConfiguration,
      renamedTexts
    )
  );
  const steps: BuilderCommand[] = [set, ...(fold ? [fold] : []), ...(swept ? [swept] : [])];
  const command = steps.length > 1 ? new CompositeCommand(set.id, steps) : set;
  // A key that moves where answers are stored takes what reads them by path along, in one step,
  // and is refused when it would put the answer where another component's is.
  const moving = movesData(node.configuration, nextConfiguration);
  const clash = moving
    ? dataPathProblemAfter(controller, (scratch) =>
        replaceScratchConfiguration(scratch, componentId, nextConfiguration)
      )
    : undefined;
  if (clash) {
    throw new Error(clash);
  }
  const moved = moving ? executeMovingData(controller, command) : (controller.editor.execute(command), undefined);
  controller.announceRenames(renamedTexts);
  keepDraftsInStep(controller, [{ componentId, propertyPath, value }]);
  controller.idError = undefined;
  controller.refreshCssClassChecks();
  // Heard inside the step a move of data opened, so a follow-up made as it is heard joins it.
  if (moved) {
    moved.join(() => controller.emitChange("edit"));
  } else {
    controller.emitChange("edit");
  }
}

/**
 * Writes a configuration value straight to the tree **without** an undo entry, the open draft
 * kept in step as {@link setProperty} keeps it. For a value a catalog owns and mirrors into
 * the tree, whose changes are not the tree's to undo: a journey renamed from the documents
 * menu, so the author's next Undo takes back their own last edit.
 */
export function setPropertyUnrecorded(
  controller: ControllerInternals,
  componentId: string,
  propertyPath: string,
  value: unknown
): void {
  assertSafePropertyPath(propertyPath);
  const tree = controller.editor.componentTree();
  const node = tree.find(componentId);
  if (!node) {
    throw new Error(`Component not found: ${componentId}`);
  }
  assertFitsAt(controller, componentId, propertyPath.split(".").length, value, `The value for "${propertyPath}"`);
  const nextConfiguration: Record<string, unknown> = isPlainObject(node.configuration)
    ? structuredClone(node.configuration)
    : {};
  writePropertyPath(nextConfiguration, propertyPath, value);
  refuseReservedPageId(controller, node.configuration, nextConfiguration);
  controller.editor.executeUnrecorded(new SetPropertyCommand(tree, componentId, propertyPath, value));
  const draft = controller.drafts.get(componentId);
  if (draft) {
    if (!isPlainObject(draft.configuration)) {
      draft.configuration = {};
    }
    // A copy: the caller editing its object later never changes what Save commits.
    writePropertyPath(draft.configuration as Record<string, unknown>, propertyPath, structuredClone(value));
  }
  controller.emitChange("edit");
}

/**
 * Writes several configuration values straight to the tree as **one** undo entry (none when
 * every value is as it was): the PDF designer filling every field of a template at once, say.
 * Each is written as
 * {@link setProperty} writes it, in order, and a grid's column fold joins the same entry.
 * An edit with `target: "rules"` sets the node's rule `propertyPath` (a key of its `rules`;
 * `undefined` removes it) in the same entry instead — a journey following a rename into the
 * rules of a presentation's own nodes; one with `target: "children"` puts `value`
 * as the node's whole children map, checked for how deep it nests and where its answers land — a journey following a
 * rename into nodes that share an id, which no edit by id reaches. Every id is checked first, so an unknown one
 * throws before anything is written. The translations of an option, message, tab or header
 * or footer part an edit deletes go in the same entry. Translations are written
 * with {@link setTranslations}, never here. `unrecorded` writes them with no entry at all, as
 * {@link setPropertyUnrecorded} does: a journey's tree following a form rename, which the form's
 * step re-derives on its Undo and Redo. A recorded batch that would put two components' answers
 * in one place throws before anything is written, as {@link setProperty} does.
 */
export function setProperties(
  controller: ControllerInternals,
  edits: ReadonlyArray<{
    componentId: string;
    propertyPath: string;
    value: unknown;
    target?: "rules" | "children" | undefined;
  }>,
  options: { unrecorded?: boolean } = {}
): void {
  if (edits.length === 0) {
    return;
  }
  // Every path first: a refused one leaves no half of the batch written and no empty entry.
  for (const edit of edits) {
    // An unknown id is named as such, before its value is measured against a place it has not.
    if (!controller.editor.componentTree().find(edit.componentId)) {
      throw new Error(`Component not found: ${edit.componentId}`);
    }
    // A rule sits one level under `rules`, a children map is the node's own `children`, a
    // setting as deep under `configuration` as its path goes.
    const levels = edit.target === "rules" ? 1 : edit.target === "children" ? 0 : edit.propertyPath.split(".").length;
    assertFitsAt(controller, edit.componentId, levels, edit.value, `The value for "${edit.propertyPath}"`);
    if (edit.target === "rules") {
      if (isPrototypeName(edit.propertyPath)) {
        throw new Error(`Invalid rule name "${edit.propertyPath}": it is a reserved name.`);
      }
    } else if (edit.target !== "children") {
      assertSafePropertyPath(edit.propertyPath);
    }
  }
  // A children map is measured where it lands too, against the component depth the server reads.
  if (edits.some((edit) => edit.target === "children")) {
    const committed = controller.editor.snapshot();
    const scratch = new ComponentTree(committed);
    for (const edit of edits) {
      if (edit.target === "children") {
        scratch.replaceChildren(edit.componentId, edit.value as Record<string, ComponentNode[]>);
      }
    }
    const deep = componentDepthProblem(committed, scratch.getRoot());
    if (deep) {
      throw new Error(deep);
    }
  }
  const tree = controller.editor.componentTree();
  const next = new Map<string, Record<string, unknown>>();
  const nextRules = new Map<string, Record<string, unknown>>();
  for (const edit of edits) {
    const node = tree.find(edit.componentId);
    if (!node) {
      throw new Error(`Component not found: ${edit.componentId}`);
    }
    if (edit.target === "rules") {
      const rules =
        nextRules.get(edit.componentId) ??
        (isPlainObject(node.rules) ? structuredClone(node.rules as Record<string, unknown>) : {});
      writeRule(rules, edit.propertyPath, edit.value);
      nextRules.set(edit.componentId, rules);
      continue;
    }
    if (edit.target === "children") {
      continue;
    }
    const configuration =
      next.get(edit.componentId) ?? (isPlainObject(node.configuration) ? structuredClone(node.configuration) : {});
    writePropertyPath(configuration, edit.propertyPath, edit.value);
    next.set(edit.componentId, configuration);
  }
  // A batch that leaves every component as it was is no edit: no undo entry, and nothing heard.
  const same = (before: unknown, after: unknown): boolean => canonicalJson(before) === canonicalJson(after);
  if (
    [...next].every(([componentId, configuration]) =>
      same(tree.find(componentId)?.configuration ?? {}, configuration)
    ) &&
    [...nextRules].every(([componentId, rules]) => same(tree.find(componentId)?.rules ?? {}, rules)) &&
    edits.every((edit) => edit.target !== "children" || same(tree.find(edit.componentId)?.children, edit.value))
  ) {
    // An open draft is still kept in step, as by any other write.
    if (keepDraftsInStep(controller, edits)) {
      controller.idError = undefined;
      controller.refreshCssClassChecks();
      controller.emitChange("edit");
    }
    return;
  }
  for (const [componentId, configuration] of next) {
    refuseReservedPageId(controller, tree.find(componentId)?.configuration, configuration);
  }
  const commands: BuilderCommand[] = edits.flatMap((edit) =>
    edit.target === "rules"
      ? []
      : [
          edit.target === "children"
            ? new ReplaceChildrenCommand(tree, edit.componentId, edit.value as Record<string, ComponentNode[]>)
            : new SetPropertyCommand(tree, edit.componentId, edit.propertyPath, edit.value)
        ]
  );
  for (const [componentId, rules] of nextRules) {
    commands.push(new SetRulesCommand(tree, componentId, rules as ComponentRules));
  }
  for (const [componentId, configuration] of next) {
    const fold = gridColumnFoldFor(controller, componentId, configuration);
    if (fold) {
      commands.push(fold);
    }
  }
  // The options, messages, tabs and parts these writes delete take their translations with them.
  let translations = controller.translationsValue ?? {};
  const renamedTexts: RenamedTextId[] = [];
  for (const [componentId, configuration] of next) {
    refuseRepeatedChromeId(controller, componentId, tree.find(componentId)?.configuration, configuration);
    translations = sweepConfigurationTexts(
      translations,
      componentId,
      componentId === controller.rootId(),
      tree.find(componentId)?.configuration,
      configuration,
      renamedTexts
    );
  }
  const swept = translationsCommand(controller, controller.translationsValue, translations);
  if (swept) {
    commands.push(swept);
  }
  const [first] = commands;
  if (!first) {
    return;
  }
  const command = commands.length === 1 ? first : new CompositeCommand(first.id, commands);
  const moving = [...next].some(([componentId, configuration]) =>
    movesData(tree.find(componentId)?.configuration, configuration)
  );
  // Refused, as a single write is, when the batch would put two answers in one place: a key that
  // moves, or a children map whose components store their answers anywhere. An unrecorded batch
  // follows a step already made elsewhere, and is not this write's to refuse.
  const clash =
    (moving || edits.some((edit) => edit.target === "children")) && !options.unrecorded
      ? dataPathProblemAfter(controller, (scratch) => {
          for (const edit of edits) {
            if (edit.target === "children") {
              scratch.replaceChildren(edit.componentId, structuredClone(edit.value) as Record<string, ComponentNode[]>);
            }
          }
          for (const [componentId, configuration] of next) {
            replaceScratchConfiguration(scratch, componentId, configuration);
          }
        })
      : undefined;
  if (clash) {
    throw new Error(clash);
  }
  const moved = options.unrecorded
    ? (controller.editor.executeUnrecorded(command), undefined)
    : moving
      ? executeMovingData(controller, command)
      : (controller.editor.execute(command), undefined);
  controller.announceRenames(renamedTexts);
  keepDraftsInStep(controller, edits);
  controller.idError = undefined;
  controller.refreshCssClassChecks();
  // Heard inside the step a move of data opened, so a follow-up made as it is heard joins it.
  if (moved) {
    moved.join(() => controller.emitChange("edit"));
  } else {
    controller.emitChange("edit");
  }
}
