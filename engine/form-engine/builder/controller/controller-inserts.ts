/**
 * Components entering the form: a palette add, an insert or paste of whole subtrees with their
 * translations, a replacement of a slot's content or of one component, and the copy a duplicate
 * places. Each is one step of the history; kept apart from the controller, which holds the tree
 * and the selection they land in.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { componentIdProblem, isValidComponentId } from "../../core/tree/component-id.js";
import { nestsPast } from "../../core/tree/nesting.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import {
  DATA_KEY_PROPERTY,
  buildDataPaths,
  buildRowCollections,
  holdsData,
  isDataScopeContainer
} from "../../core/tree/data-scope.js";
import { pluckKeyMovesOf, rowKeyMoveOf, type ValuePathMove } from "../formula/rename.js";
import { kernelStructureLimits, kernelStructureMessage } from "../../core/expressions/definition-structure.js";
import { sizeWords } from "../definition-budget.js";
import { supportedLocaleCodes } from "../../core/localization/supported-locales.js";
import {
  addressKey,
  copyTranslations,
  listTranslations,
  pruneTranslations,
  readFormTranslations,
  writeTranslationEntry,
  type FormTranslations
} from "../../core/localization/translations.js";
import {
  AddComponentCommand,
  CompositeCommand,
  RemoveComponentCommand,
  ReplaceChildrenCommand
} from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { canAcceptInSlot } from "../tree-editor/slot-constraints.js";
import { slotChildren } from "../../core/tree/slots.js";
import { followCollectionPath, dataPathProblemAfter, scratchTreeOf } from "./controller-data-paths.js";
import type { ControllerInternals } from "./controller-internals.js";
import { translationsCommand } from "./controller-languages.js";
import { addTarget, subtreeSlotProblem } from "./controller-placement.js";
import { validateId } from "./controller-problems.js";
import { isRecord } from "../../core/util/values.js";
import { textsOf } from "./controller-texts.js";
import { moveRowKeysInRules, repointCopiedReferences } from "../references/rewrite-rules.js";
import { FORM_TOO_DEEP, reusedNodes, collectIds } from "./controller-tree-shape.js";
import { isStarterSubmitButton } from "../starter-submit.js";
import { collectNodes } from "../../core/tree/walk.js";
import type {
  AddComponentInit,
  InsertComponentEntry,
  InsertComponentsOptions,
  InsertComponentsResult
} from "./controller-types.js";
import { sweepConfigurationTexts, type RenamedTextId } from "./translation-rules.js";

/** {@link add} at `index` in the slot (the end when `undefined`); the new id, or `undefined` when refused. */
export function addNode(
  controller: ControllerInternals,
  type: string,
  parentId: string | undefined,
  slotId: string | undefined,
  index: number | undefined,
  init?: AddComponentInit
): string | undefined {
  const created = controller.newNodeForType(type);
  const wantedId = init?.id?.trim();
  const node: ComponentNode =
    wantedId && !controller.editor.componentTree().find(wantedId) && validateId(controller, "", wantedId) === undefined
      ? { ...created, id: wantedId }
      : created;
  // A path seeded from the template's id (a data grid's) follows the id the author chose.
  if (node !== created) {
    followCollectionPath(node, created.id, wantedId!);
  }
  if (init?.configuration) {
    node.configuration = {
      ...(isRecord(node.configuration) ? (node.configuration as Record<string, unknown>) : {}),
      ...structuredClone(init.configuration)
    };
  }
  const id = node.id;
  const target = addTarget(controller, parentId, slotId, type);
  // No position named: the end of the slot, except that a `content` slot closed by the Submit
  // button File > New seeded, untouched (`isStarterSubmitButton`), takes the newcomer before it, so
  // that Submit stays last as fields are added. A named index, a
  // drop, a move, or a Submit the author changed or moved off the end places it where asked, or at the end.
  const position = index ?? beforeSeededSubmit(controller, target);
  // The same subtree checks an insert makes: a child its slot refuses, a page id no translation could be keyed by.
  const clash =
    subtreeSlotProblem(controller, node) ??
    growthProblem(controller, [node], []) ??
    dataPathProblemAfter(controller, (tree) => tree.insert(node, target.parentId, target.slotId, position));
  if (clash) {
    controller.dropError = clash;
    controller.emitChange("edit");
    return undefined;
  }
  try {
    controller.editor.execute(
      new AddComponentCommand(
        controller.editor.componentTree(),
        node,
        target.parentId,
        target.slotId,
        position,
        controller.resolver
      )
    );
  } catch (error) {
    controller.dropError =
      error instanceof Error ? error.message : controller.builderWords().text("controller.notAllowed");
    controller.emitChange("edit");
    return undefined;
  }
  controller.dropError = undefined;
  controller.selectedId = id;
  controller.emitChange("add");
  return id;
}

/** The seeded Submit's index when it closes `target`'s `content` slot (see {@link addNode}); else `undefined`, the end. */
export function beforeSeededSubmit(
  controller: ControllerInternals,
  target: { parentId: string; slotId: string }
): number | undefined {
  if (target.slotId !== "content") {
    return undefined;
  }
  const group = slotChildren(controller.editor.componentTree().find(target.parentId), target.slotId) ?? [];
  const last = group[group.length - 1];
  return last && isStarterSubmitButton(last) ? group.length - 1 : undefined;
}

/**
 * Places several whole subtrees as **one** undoable edit — a form built from a data model is
 * one thing to the author, and one Undo takes it all back. Each entry lands where
 * {@link add} would put its type unless it names a parent, a slot and an index.
 *
 * Everything is checked before anything is placed, and a refusal places nothing: every id in
 * every subtree must be usable, new and claimed by nothing beside the tree ({@link
 * BuilderControllerOptions.claimedIds}; the tree only checks a subtree's top node), every
 * child must be one its parent's slot takes, and no answer may land where another component's
 * is. A refusal sets {@link dropError}, as a refused drop does.
 */
export function insertComponents(
  controller: ControllerInternals,
  entries: readonly InsertComponentEntry[],
  options: InsertComponentsOptions = {}
): InsertComponentsResult {
  if (entries.length === 0) {
    return { ok: true, ids: [] };
  }
  // Measured before the copy, whose recursion a node nested thousands of levels would exhaust;
  // where each node lands is weighed after it, with the whole tree.
  if (entries.some((entry) => nestsPast(entry.node))) {
    return refuseInsert(controller, FORM_TOO_DEEP);
  }
  const tree = controller.editor.componentTree();
  const claimed = new Set(controller.claimedIds());
  const copied = new Set(Object.keys(options.copiedFrom ?? {}));
  const placed = entries.map((entry) => {
    // A grid arriving with no collection binding is bound at its id before its ids and slots
    // are judged, as a load does (`normalizeRoot`).
    const node = structuredClone(normalizeDataGrids(entry.node));
    return { node, target: addTarget(controller, entry.parentId, entry.slotId, node.type), index: entry.index };
  });
  const taken = new Set<string>();
  for (const { node } of placed) {
    for (const id of collectIds(node)) {
      if (!isValidComponentId(id)) {
        return refuseInsert(controller, componentIdProblem(id)!);
      }
      if (taken.has(id) || tree.find(id)) {
        return refuseInsert(controller, `The id "${id}" is already used.`);
      }
      if (claimed.has(id)) {
        return refuseInsert(controller, controller.claimedIdError(id) as string);
      }
      // A duplicate's own ids were made clear of the reserved ones (`copyOf`); any other is checked.
      const reserved = copied.has(id) ? undefined : controller.reservedIdError(id);
      if (reserved) {
        return refuseInsert(controller, reserved);
      }
      taken.add(id);
    }
    const slotProblem = subtreeSlotProblem(controller, node);
    if (slotProblem) {
      return refuseInsert(controller, slotProblem);
    }
  }
  const clash = dataPathProblemAfter(controller, (scratch) => {
    for (const { node, target, index } of placed) {
      scratch.insert(node, target.parentId, target.slotId, index);
    }
  });
  if (clash) {
    return refuseInsert(controller, clash);
  }
  const commands: BuilderCommand[] = placed.map(
    ({ node, target, index }) =>
      new AddComponentCommand(tree, node, target.parentId, target.slotId, index, controller.resolver)
  );
  // A copy carries its translations under its new ids; a paste carries what the clipboard holds.
  let translations = controller.translationsValue ?? {};
  for (const [copy, original] of Object.entries(options.copiedFrom ?? {})) {
    translations = copyTranslations(translations, "components", original, copy);
  }
  entries.forEach((entry, index) => {
    if (entry.translations) {
      translations = withPastedTranslations(controller, translations, placed[index]!.node, entry.translations);
    }
  });
  const grown = growthProblem(
    controller,
    placed.map(({ node }) => node),
    [],
    translations
  );
  if (grown) {
    return refuseInsert(controller, grown);
  }
  const carried = translationsCommand(controller, controller.translationsValue, translations);
  if (carried) {
    commands.push(carried);
  }
  try {
    const [only] = commands;
    controller.editor.execute(commands.length === 1 && only ? only : new CompositeCommand("ADD_COMPONENT", commands));
  } catch (error) {
    return refuseInsert(
      controller,
      error instanceof Error ? error.message : controller.builderWords().text("controller.notAllowedMany")
    );
  }
  const ids = placed.map(({ node }) => node.id);
  controller.dropError = undefined;
  if ((options.select ?? "first") === "first") {
    controller.selectedId = ids[0];
    controller.idError = undefined;
    controller.dataKeyError = undefined;
    controller.refreshCssClassChecks();
  }
  controller.emitChange("add");
  return { ok: true, ids };
}

/**
 * Replaces what the form root's slot (`content` by default) holds with `nodes`, as **one**
 * undoable edit; the root's own settings stay. Components named in `keep` stay too, after the
 * new ones, in their order — a form's closing buttons, say. Checked like
 * {@link insertComponents}: the new ids only have to avoid what remains (the root, its other
 * slots and what is kept) and what is claimed beside the tree, so a rebuilt form may reuse the
 * ids it replaces. Drafts of the removed components go with them, a reused id's too (its draft
 * holds the old component's settings); the selection is dropped if it went too.
 */
export function replaceContent(
  controller: ControllerInternals,
  nodes: readonly ComponentNode[],
  options: { slotId?: string; keep?: readonly string[] } = {}
): InsertComponentsResult {
  const tree = controller.editor.componentTree();
  const root = tree.getRoot();
  const slotId = options.slotId ?? "content";
  const keep = new Set(options.keep ?? []);
  // The tree's own nodes: what stays is the same node to the history, what is new is new
  // whatever its id (`ReplaceChildrenCommand`), so a rename later follows the right one.
  const live = tree.find(root.id)?.children ?? {};
  const current = live[slotId] ?? [];
  const kept = current.filter((child) => keep.has(child.id));
  // Measured before the copy, as insertComponents does.
  if (nodes.some((node) => nestsPast(node))) {
    return refuseInsert(controller, FORM_TOO_DEEP);
  }
  const fresh = nodes.map((node) => structuredClone(normalizeDataGrids(node)));
  const nextChildren: Record<string, ComponentNode[]> = { ...live, [slotId]: [...fresh, ...kept] };

  const remaining = new Set<string>([root.id]);
  for (const [otherSlot, group] of Object.entries(root.children ?? {})) {
    for (const child of otherSlot === slotId ? kept : group) {
      for (const id of collectIds(child)) {
        remaining.add(id);
      }
    }
  }
  const taken = new Set<string>();
  const claimed = new Set(controller.claimedIds());
  for (const node of fresh) {
    for (const id of collectIds(node)) {
      if (!isValidComponentId(id)) {
        return refuseInsert(controller, componentIdProblem(id)!);
      }
      if (taken.has(id) || remaining.has(id)) {
        return refuseInsert(controller, `The id "${id}" is already used.`);
      }
      if (claimed.has(id)) {
        return refuseInsert(controller, controller.claimedIdError(id) as string);
      }
      // An id the slot already holds is kept, not taken.
      const reserved = controller.editor.componentTree().find(id) ? undefined : controller.reservedIdError(id);
      if (reserved) {
        return refuseInsert(controller, reserved);
      }
      taken.add(id);
    }
  }
  const top = nextChildren[slotId] ?? [];
  for (let index = 0; index < top.length; index += 1) {
    const acceptance = canAcceptInSlot(root, top[index]!, slotId, index, controller.resolver);
    if (!acceptance.ok) {
      return refuseInsert(controller, acceptance.reason ?? controller.builderWords().text("controller.notAllowed"));
    }
  }
  for (const node of fresh) {
    const slotProblem = subtreeSlotProblem(controller, node);
    if (slotProblem) {
      return refuseInsert(controller, slotProblem);
    }
  }
  // Checked against an empty form, not the one being replaced: what goes may clash freely.
  const clash =
    dataPathProblemAfter(controller, (scratch) => scratch.replaceChildren(root.id, nextChildren)) ??
    growthProblem(
      controller,
      fresh,
      current.filter((child) => !keep.has(child.id))
    );
  if (clash) {
    return refuseInsert(controller, clash);
  }

  const leaving = current.filter((child) => !keep.has(child.id));
  const going = leaving.flatMap((child) => collectIds(child));
  // What goes takes its translations with it, from every language and in the same undo entry; an id the new content reuses keeps them (a changed string flags them stale),
  // but not those of an option, message or tab its new configuration no longer has.
  const staying = new Set([...fresh, ...kept].flatMap((node) => collectIds(node)));
  const renamedTexts: RenamedTextId[] = [];
  const prune = pruneOwnersCommand(
    controller,
    going.filter((id) => !staying.has(id)),
    leaving.flatMap((child) => reusedNodes(child, fresh)),
    renamedTexts
  );
  const replacement = new ReplaceChildrenCommand(tree, root.id, nextChildren);
  controller.editor.execute(prune ? new CompositeCommand("REPLACE_CONTENT", [replacement, prune]) : replacement);
  controller.announceRenames(renamedTexts);
  // A draft is of the node it was opened on, which is gone even when a new one reuses its id.
  for (const id of going) {
    controller.drafts.delete(id);
  }
  controller.heldAction = undefined;
  controller.dropError = undefined;
  controller.reconcileSelection();
  controller.emitChange("edit");
  return { ok: true, ids: fresh.map((node) => node.id) };
}

/**
 * Puts `node` in the place of the component `componentId` — its parent, its slot, its index —
 * as **one** undoable edit: a journey's question asked differently. Only what comes
 * is checked, as {@link insertComponents} checks it (its ids usable, new but for what goes,
 * claimed by nothing; its parent's slot taking it), so nothing else the tree holds — a
 * hand-written node the slots would refuse now — stands in its way. Drafts of what goes go
 * with it, and a selection inside it is put down.
 */
export function replaceComponent(
  controller: ControllerInternals,
  componentId: string,
  node: ComponentNode
): InsertComponentsResult {
  const tree = controller.editor.componentTree();
  const location = tree.locate(componentId);
  if (location?.parentId === undefined || location.slotId === undefined || location.index === undefined) {
    return refuseInsert(controller, `Component not found: ${componentId}`);
  }
  const { parentId, slotId, index } = location;
  // Measured before the copy, as insertComponents does.
  if (nestsPast(node)) {
    return refuseInsert(controller, FORM_TOO_DEEP);
  }
  const fresh = structuredClone(normalizeDataGrids(node));
  const going = new Set(collectIds(location.node));
  const claimed = new Set(controller.claimedIds());
  const taken = new Set<string>();
  for (const id of collectIds(fresh)) {
    if (!isValidComponentId(id)) {
      return refuseInsert(controller, componentIdProblem(id)!);
    }
    if (taken.has(id) || (tree.find(id) && !going.has(id))) {
      return refuseInsert(controller, `The id "${id}" is already used.`);
    }
    if (claimed.has(id)) {
      return refuseInsert(controller, controller.claimedIdError(id) as string);
    }
    // An id the replaced component already holds is kept, not taken.
    const reserved = going.has(id) ? undefined : controller.reservedIdError(id);
    if (reserved) {
      return refuseInsert(controller, reserved);
    }
    taken.add(id);
  }
  const commands: BuilderCommand[] = [
    new RemoveComponentCommand(tree, componentId),
    new AddComponentCommand(tree, fresh, parentId, slotId, index, controller.resolver)
  ];
  const arriving = new Set(collectIds(fresh));
  const renamedTexts: RenamedTextId[] = [];
  const prune = pruneOwnersCommand(
    controller,
    [...going].filter((id) => !arriving.has(id)),
    reusedNodes(location.node, [fresh]),
    renamedTexts
  );
  if (prune) {
    commands.push(prune);
  }
  const problem =
    subtreeSlotProblem(controller, fresh) ??
    growthProblem(controller, [fresh], [location.node]) ??
    dataPathProblemAfter(controller, (scratch) => {
      scratch.remove(componentId);
      scratch.insert(fresh, parentId, slotId, index);
    });
  if (problem) {
    return refuseInsert(controller, problem);
  }
  try {
    controller.editor.execute(new CompositeCommand("REPLACE_COMPONENT", commands));
  } catch (error) {
    return refuseInsert(
      controller,
      error instanceof Error ? error.message : controller.builderWords().text("controller.notAllowed")
    );
  }
  controller.announceRenames(renamedTexts);
  for (const id of going) {
    controller.drafts.delete(id);
  }
  controller.heldAction = undefined;
  controller.dropError = undefined;
  controller.reconcileSelection();
  controller.emitChange("edit");
  return { ok: true, ids: [fresh.id] };
}

/**
 * `map` with the translations of another form's `fragment` for the subtree `node` written in
 * (paste carries what the clipboard holds). Only languages this form declares and
 * texts `node`'s subtree words are taken. Each entry is written as the clipboard held it
 * (`writeTranslationEntry`): a current one stays current, and a stale one keeps its exact
 * `source`, so it stays flagged "Source changed" against the text it answered.
 */
export function withPastedTranslations(
  controller: ControllerInternals,
  map: FormTranslations,
  node: ComponentNode,
  fragment: FormTranslations
): FormTranslations {
  const wanted = readFormTranslations(fragment, supportedLocaleCodes(controller.localizationValue));
  if (!wanted) {
    return map;
  }
  const defaults = new Map(
    textsOf(controller, node, false, {}).map((text) => [addressKey(text.address), text.default])
  );
  const declared = new Set(supportedLocaleCodes(controller.localizationValue));
  let next = map;
  for (const { locale, address, entry } of listTranslations(wanted)) {
    const known = address.kind === "components" ? defaults.get(addressKey(address)) : undefined;
    if (known === undefined || !declared.has(locale)) {
      continue;
    }
    next = writeTranslationEntry(next, locale, address, entry);
  }
  return next;
}

/**
 * The command that prunes everything under the component ids `ids` from every language (a delete prunes), or `undefined` when the map holds nothing for them. It rides the same
 * undo entry as the removal, so an Undo brings the translations back with the components.
 *
 * `reused` are the components a replacement puts back under an id that was there: each keeps
 * its words, swept against its new configuration as an edit of it is (the entries of an option,
 * message or tab it no longer has pruned, an option's retyped value followed). The ids that
 * sweep moves are pushed on `renamed`. `cleared`, when given, rewrites the map once that is done:
 * the translations of the references a removal clears.
 */
export function pruneOwnersCommand(
  controller: ControllerInternals,
  ids: Iterable<string>,
  reused: ReadonlyArray<{ before: ComponentNode; after: ComponentNode }> = [],
  renamed?: RenamedTextId[],
  cleared?: (map: FormTranslations) => FormTranslations
): BuilderCommand | undefined {
  let next = controller.translationsValue ?? {};
  for (const id of ids) {
    next = pruneTranslations(next, { kind: "components", owner: id });
  }
  for (const { before, after } of reused) {
    next = sweepConfigurationTexts(next, after.id, false, before.configuration, after.configuration, renamed);
  }
  // What a removal that clears its references takes from the translations of what named it.
  if (cleared) {
    next = cleared(next);
  }
  return translationsCommand(controller, controller.translationsValue, next);
}

/** UTF-8 bytes of `value`'s JSON, the way a load counts a definition. */
function jsonBytes(value: unknown): number {
  return value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * Why placing `added` where `removed` stood would take the form past the kernel's component cap
 * (`kernelStructureLimits().components`, which a server check refuses) or past the definition
 * budget ({@link BuilderController.definitionBudget}), in words; `undefined` when it fits. An edit
 * that adds nothing is never refused here, so a form already past either can still be trimmed.
 * `translations`: the map as the edit leaves it, when it carries entries in.
 */
export function growthProblem(
  controller: ControllerInternals,
  added: readonly ComponentNode[],
  removed: readonly ComponentNode[],
  translations?: FormTranslations
): string | undefined {
  const count = (nodes: readonly ComponentNode[]): number =>
    nodes.reduce((total, node) => total + collectNodes(node).length, 0);
  const growth = count(added) - count(removed);
  const tree = controller.editor.componentTree();
  const cap = kernelStructureLimits().components;
  if (growth > 0 && tree.descendantsOf(tree.rootId()).length + growth > cap) {
    return kernelStructureMessage("definition.tooManyComponents", cap);
  }
  const extra =
    jsonBytes(added) -
    jsonBytes(removed) +
    (translations === undefined ? 0 : jsonBytes(translations) - jsonBytes(controller.translationsValue ?? {}));
  const budget = extra > 0 ? controller.definitionBudget?.(extra) : undefined;
  if (budget !== undefined && budget.size > budget.limit) {
    return controller.builderWords().text("controller.pastSizeLimit", {
      size: sizeWords(budget.size, "up"),
      limit: sizeWords(budget.limit, "down")
    });
  }
  return undefined;
}

export function refuseInsert(controller: ControllerInternals, error: string): InsertComponentsResult {
  controller.dropError = error;
  controller.emitChange("edit");
  return { ok: false, ids: [], error };
}

/** {@link duplicate}'s copy of `original`: new ids, keys out of the original's place, rules re-pointed; with the old id → new id pairs. `undefined` when no id can be found. */
export function copyOf(
  controller: ControllerInternals,
  original: ComponentNode
): { node: ComponentNode; renames: ReadonlyMap<string, string> } | undefined {
  const taken = new Set([
    ...controller.allNodeIds(),
    ...(controller.modeHooks.reservedIds?.() ?? []),
    ...(controller.modeHooks.claimedIds?.() ?? [])
  ]);
  const renames = new Map<string, string>();
  for (const node of collectNodes(original)) {
    const match = /^(.*?)_(\d+)$/.exec(node.id);
    const base = match?.[1] || node.id;
    let n = match ? Number(match[2]) + 1 : 2;
    while (taken.has(`${base}_${n}`)) {
      n += 1;
    }
    const id = `${base}_${n}`;
    if (!isValidComponentId(id)) {
      return undefined;
    }
    taken.add(id);
    renames.set(node.id, id);
  }
  const copy = structuredClone(original);
  const visit = (node: ComponentNode, sameScope: boolean): void => {
    node.id = renames.get(node.id) ?? node.id;
    const configuration = isRecord(node.configuration) ? (node.configuration as Record<string, unknown>) : undefined;
    if (sameScope && configuration && DATA_KEY_PROPERTY in configuration) {
      delete configuration[DATA_KEY_PROPERTY];
    }
    if (node.collection) {
      delete node.collection.collectionPath;
    }
    // Below a data-scoping container or a repeating section, places hang off its new one.
    const childScope = sameScope && !isDataScopeContainer(node) && node.collection === undefined;
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child, childScope);
      }
    }
  };
  visit(copy, true);
  // The rules read the copies, and the row fields name them: the copied section's rows hold the copies.
  repointCopiedReferences(copy, renames);
  followCopiedRowKeys(controller, original, copy, renames);
  controller.modeHooks.copied?.(copy, renames);
  return { node: copy, renames };
}

/**
 * The rules in `copy` that read a row key of a copied row field read the copy's key: `row.<key>`
 * in the field's own row, and `pluck(<section>, "<key>")` or `<section>.0.<key>` of a section copied
 * with it. A read of a section outside the copy still reads that section's rows. A field with no data key of
 * its own takes its row key from its id, which the copy renamed. The keys are read where the copy
 * lands, beside `original`, in place; nothing changes when the copy cannot be placed there (the
 * insert says why).
 */
function followCopiedRowKeys(
  controller: ControllerInternals,
  original: ComponentNode,
  copy: ComponentNode,
  renames: ReadonlyMap<string, string>
): void {
  const tree = controller.editor.componentTree();
  const place = tree.locate(original.id);
  if (!place?.parentId || place.slotId === undefined || place.index === undefined) {
    return;
  }
  const scratch = scratchTreeOf(controller.editor.snapshot());
  try {
    scratch.insert(structuredClone(copy), place.parentId, place.slotId, place.index + 1);
  } catch {
    return;
  }
  const paths = buildDataPaths(scratch.getRoot());
  const keysByCollection = new Map<string, { from: string; to: string }[]>();
  const moves: ValuePathMove[] = [];
  for (const [from, to] of renames) {
    // Only a component that stores answers is a row key (a container that scopes no data is none).
    const copied = scratch.find(to);
    const before = paths.get(from);
    const after = paths.get(to);
    if (before === undefined || after === undefined || !copied || !holdsData(copied)) {
      continue;
    }
    const move = { from: before, to: after };
    moves.push(move);
    const key = rowKeyMoveOf(move);
    if (key && key.from !== key.to) {
      keysByCollection.set(key.collection, [...(keysByCollection.get(key.collection) ?? []), key]);
    }
  }
  if (keysByCollection.size === 0) {
    return;
  }
  const rows = buildRowCollections(scratch.getRoot());
  const copies = new Set(renames.values());
  const plucked = pluckKeyMovesOf(scratch.getRoot(), moves).map((move) => ({
    ...move,
    sections: move.sections.filter((id) => copies.has(id))
  }));
  for (const node of collectNodes(copy)) {
    if (node.rules) {
      const collection = rows.get(node.id);
      node.rules = moveRowKeysInRules(
        node.rules,
        collection === undefined ? undefined : keysByCollection.get(collection),
        plucked
      );
    }
  }
}
