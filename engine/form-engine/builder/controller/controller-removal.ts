/**
 * Components leaving the form: a removal with its drafts, its translations and, when asked, the
 * references to it cleared in the same step. Kept apart from the controller, which holds the tree
 * and the selection a removal puts down.
 */
import type { FormTranslations } from "../../core/localization/translations.js";
import {
  CompositeCommand,
  RemoveComponentCommand,
  SetPropertyCommand,
  SetRulesCommand
} from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { rowFieldsCommand } from "./controller-commands.js";
import { draftRulesCommand } from "./controller-drafts.js";
import { pruneOwnersCommand } from "./controller-inserts.js";
import type { ControllerInternals } from "./controller-internals.js";
import { outsideCommand } from "./controller-languages.js";
import { slotMinReason } from "./controller-placement.js";
import { collectIds } from "./controller-tree-shape.js";
import { removalOf, rowKeysOf, rulesWithout, withoutDependents } from "./dependents.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { answerPathReads, textWithout } from "../references/removal.js";
import { rewritePdfTextTranslations } from "../references/rewrite-translation-texts.js";
import { clearPrintSlotReferences } from "../references/rewrite-print.js";
import { withoutReviewLabelTranslations } from "../references/rewrite-translations.js";

/**
 * The commands that clear what names `componentId`: the rules of other components, and the
 * journeys' and layouts' blocks through the modes' documents (the same seam a language change
 * rewrites them by, so an Undo carries just this change back onto what the author did there since).
 */
export function referenceClearing(controller: ControllerInternals, componentId: string): BuilderCommand[] {
  const cleared = withoutDependents(controller.dependentsSource(), componentId);
  const tree = controller.editor.componentTree();
  const commands: BuilderCommand[] = cleared.rules.map(
    (entry) => new SetRulesCommand(tree, entry.componentId, entry.rules)
  );
  if (cleared.print) {
    commands.push(new SetPropertyCommand(tree, tree.rootId(), "print", cleared.print));
  }
  const outside = outsideCommand(controller, (document, value) => {
    if (document.id === "journeys" && cleared.journey !== undefined) {
      return cleared.journey;
    }
    return document.id === "pdf" && cleared.pdf !== undefined ? cleared.pdf : value;
  });
  if (outside) {
    commands.push(outside);
  }
  return commands;
}

/**
 * Removes the component and its subtree (one undo entry). With `removeReferences` the
 * references to it go in the same entry — rules that read it, journey questions and conditions,
 * PDF bindings ({@link withoutDependents}) — so one Undo brings back the component and
 * everything that named it. Without it they stay, and show as missing where the builder
 * already says so (a rule's field gone, a journey page's question, a PDF field's source).
 */
export function remove(
  controller: ControllerInternals,
  componentId: string,
  options: { removeReferences?: boolean } = {}
): void {
  if (controller.isFixedNode(componentId)) {
    throw new Error(`Component "${componentId}" cannot be removed`);
  }
  const short = slotMinReason(controller, componentId);
  if (short !== undefined) {
    throw new Error(short);
  }
  // Only a host can remove anything while the prompt is up (the panel is covered), and
  // what the author was about to do may no longer make sense afterwards.
  controller.heldAction = undefined;
  const removed = controller.editor.componentTree().find(componentId);
  // What the subtree's fields are called in their rows, before they go: an open draft's rules read them by key.
  const taken = removed ? removalOf(controller.editor.componentTree().getRoot(), componentId) : undefined;
  const removal = new RemoveComponentCommand(controller.editor.componentTree(), componentId);
  const references = options.removeReferences && removed ? referenceClearing(controller, componentId) : [];
  // The references first and the removal last: an Undo puts the component back before it
  // puts the rules and blocks that name it back. Its translations go in the same entry, from
  // every language (delete prunes), and come back with it; with its references, so do the
  // translations of the Check answers wording of its row the journeys' block loses, and the
  // placeholders that read it in the header's and footer's and the PDF texts' translations.
  const root = controller.editor.componentTree().getRoot();
  const pdf = controller
    .outsideDocuments?.()
    .find((document) => document.id === "pdf")
    ?.read() as PdfConfiguration | undefined;
  const cleared =
    options.removeReferences && taken
      ? (map: FormTranslations): FormTranslations => {
          const printed = clearPrintSlotReferences(root, withoutReviewLabelTranslations(map, taken.ids), (path) =>
            answerPathReads(path, taken)
          ).translations;
          return rewritePdfTextTranslations(printed, pdf, (text) => textWithout(text, taken.ids) as string) ?? {};
        }
      : undefined;
  const prune = removed ? pruneOwnersCommand(controller, collectIds(removed), [], undefined, cleared) : undefined;
  // A rule an open draft holds would write the reference back at its Save, whether or not
  // the committed tree had one to clear. Cleared in the same entry, an Undo gives it back.
  const drafted =
    options.removeReferences && removed && taken
      ? draftRulesCommand(controller, (id, rules) => rulesWithout(rules, taken.ids, rowKeysOf(taken, id)))
      : undefined;
  // A section outside the subtree that lists one of its fields among its row fields lists it no more, references or not.
  const rowFields = removed
    ? rowFieldsCommand(controller.editor.componentTree(), new Set(collectIds(removed)))
    : undefined;
  const steps = [
    ...(drafted ? [drafted] : []),
    ...references,
    ...(prune ? [prune] : []),
    ...(rowFields ? [rowFields] : []),
    removal
  ];
  controller.editor.execute(steps.length > 1 ? new CompositeCommand("REMOVE_COMPONENT", steps) : removal);
  // A draft for a component that no longer exists would be committed onto nothing, so it
  // goes with the subtree it belonged to.
  controller.drafts.delete(componentId);
  if (removed) {
    for (const node of collectIds(removed)) {
      controller.drafts.delete(node);
    }
  }
  // The selection goes with the subtree: the removed component, or one inside it (a button in
  // a group, a field in a panel) — the inspector would otherwise read a component that is gone.
  if (
    controller.selectedId !== undefined &&
    (controller.selectedId === componentId || !controller.editor.componentTree().find(controller.selectedId))
  ) {
    controller.selectedId = undefined;
    controller.idError = undefined;
    controller.cssClassError = undefined;
    controller.cssClassWarning = undefined;
    controller.dataKeyError = undefined;
  }
  controller.emitChange("remove");
}

/**
 * Removes several components as **one** undoable edit — a journey's questions whose component
 * the form no longer has. Ids not in the tree, fixed ones, the root, and ones inside
 * another listed component (which goes with it) are passed over. Drafts go with what they
 * belonged to, and a selection inside what went is dropped. Returns the ids removed, in the
 * order given; nothing removed is no edit and no change.
 */
export function removeComponents(controller: ControllerInternals, componentIds: readonly string[]): string[] {
  const tree = controller.editor.componentTree();
  const rootId = controller.rootId();
  // What can go: the root, a fixed node or an id not in the tree never does, and so takes
  // nothing along with it either.
  const listed = new Set(
    componentIds.filter((id) => id !== rootId && tree.find(id) !== undefined && !controller.isFixedNode(id))
  );
  const within = (id: string): boolean => {
    // Whether an ancestor of `id` is listed too, and so takes it along.
    let parentId = tree.locate(id)?.parentId;
    while (parentId !== undefined) {
      if (listed.has(parentId)) {
        return true;
      }
      parentId = tree.locate(parentId)?.parentId;
    }
    return false;
  };
  // A slot keeps its `min`: of the ones listed from one slot, those it cannot spare stay, and
  // the canvas says why, as it says why a drop was refused.
  const leaving = new Map<string, number>();
  let short: string | undefined;
  const ids = [...listed].filter((id) => {
    if (within(id)) {
      return false;
    }
    const place = controller.parentOf(id);
    const key = place ? `${place.parentId}\u0000${place.slotId}` : "";
    const reason = slotMinReason(controller, id, leaving.get(key) ?? 0);
    if (reason !== undefined) {
      short ??= reason;
      return false;
    }
    leaving.set(key, (leaving.get(key) ?? 0) + 1);
    return true;
  });
  if (short !== undefined) {
    controller.dropError = short;
    if (ids.length === 0) {
      controller.emitChange("edit");
    }
  }
  if (ids.length === 0) {
    return [];
  }
  controller.heldAction = undefined;
  const gone = new Set(ids.flatMap((id) => collectIds(tree.find(id)!)));
  const rowFields = rowFieldsCommand(tree, gone);
  const commands: BuilderCommand[] = [
    ...(rowFields ? [rowFields] : []),
    ...ids.map((id) => new RemoveComponentCommand(tree, id))
  ];
  const prune = pruneOwnersCommand(controller, gone);
  if (prune) {
    commands.push(prune);
  }
  const [only] = commands;
  controller.editor.execute(commands.length === 1 && only ? only : new CompositeCommand("REMOVE_COMPONENT", commands));
  for (const id of gone) {
    controller.drafts.delete(id);
  }
  if (controller.selectedId !== undefined && gone.has(controller.selectedId)) {
    controller.selectedId = undefined;
    controller.idError = undefined;
    controller.cssClassError = undefined;
    controller.cssClassWarning = undefined;
    controller.dataKeyError = undefined;
  }
  controller.emitChange("remove");
  return ids;
}

/** {@link remove} with `removeReferences` for each of `componentIds` the tree can give up; the ids removed. */
export function removeEachWithReferences(controller: ControllerInternals, componentIds: readonly string[]): string[] {
  const removed: string[] = [];
  let short: string | undefined;
  for (const id of componentIds) {
    if (id !== controller.rootId() && !controller.isFixedNode(id) && controller.editor.componentTree().find(id)) {
      // A slot keeps its `min`: what it cannot spare stays, and the canvas says why.
      const reason = slotMinReason(controller, id);
      if (reason !== undefined) {
        short ??= reason;
        continue;
      }
      controller.remove(id, { removeReferences: true });
      removed.push(id);
    }
  }
  if (short !== undefined) {
    controller.dropError = short;
    controller.emitChange("edit");
  }
  return removed;
}
