/**
 * A drag and drop on the canvas: what was dragged, whether it may land where it was dropped, and
 * the add or the move it makes. Kept apart from the controller, which holds the tree and the
 * selection the drop changes.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { buildRowCollections } from "../../core/tree/data-scope.js";
import {
  applyDropIntent,
  readDragPayload,
  toDropIntent,
  type BuilderDragPayload,
  type BuilderDropIntent,
  type DataTransferLike
} from "../drag-drop/html5-drag-drop.js";
import type { RenameStep } from "../history/rename-step.js";
import { MoveComponentCommand } from "../tree-editor/tree-editor.js";
import { dataPathProblemAfter, dataPlacesOf, scratchTreeOf } from "./controller-data-paths.js";
import { holdUnlessClean, holdMoveUnlessClean } from "./controller-held-actions.js";
import { beforeSeededSubmit, growthProblem } from "./controller-inserts.js";
import type { ControllerInternals } from "./controller-internals.js";
import { findUnownedReads, unownedReadMessage, unownedReads } from "./controller-problems.js";
import { executeMovingData, sameEntries } from "./controller-renames.js";
import { fixedMoveReason, isOwnPlace, moveIndexAfterRemoval, subtreeSlotProblem } from "./controller-placement.js";
import { isRecord } from "../../core/util/values.js";
import type { HeldRun } from "./controller-types.js";
import { refusesForm, type UnownedRead } from "../logic/unowned-reads.js";

/**
 * Where a new component dropped at `target` goes. A form that holds only the Submit button it
 * started with shows its drop prompt under that button, so the first component dropped there would
 * land after it: it goes before, as an add with no position does (see addNode). Any other drop
 * places where it was dropped. The canvas asks too, so its marker shows where the drop will land.
 */
export function newComponentDropIndex(
  controller: ControllerInternals,
  target: { parentId: string; slotId: string; index: number }
): number {
  return target.index > 0 && beforeSeededSubmit(controller, target) === 0 ? 0 : target.index;
}

export function applyDrop(
  controller: ControllerInternals,
  dataTransfer: DataTransferLike,
  parentId: string,
  slotId: string,
  index: number
): void {
  const read = readDragPayload(dataTransfer);
  if (!read) {
    return;
  }
  let payload: BuilderDragPayload = read;
  if (read.kind === "template-component") {
    // A drag's data is anyone's to write (another window, another page): only the type is
    // trusted, and only when it is one this builder offers. The node is built here, from that
    // type, with ids of this form's own; the payload's configuration is data laid over it.
    const template = templateFromDragged(controller, read.component);
    if (!template) {
      return;
    }
    payload = { kind: "template-component", component: template };
  }
  const target = { parentId, slotId, index };

  if (payload.kind === "template-component") {
    target.index = newComponentDropIndex(controller, target);
  }

  if (payload.kind === "existing-component") {
    // An id names a component in the form the drag began in: dropped here from another
    // builder, the same id would move this form's own component, so only this builder's
    // drags move anything.
    if (payload.source !== controller.dragSource) {
      return;
    }
    // A drag's data is anyone's to write: it cannot move what move() refuses (the root, a
    // fixed node, an id the tree does not hold).
    if (!controller.parentOf(payload.componentId)) {
      return;
    }
    if (controller.isFixedNode(payload.componentId)) {
      // Said on the canvas, in the words move() and the Move to list use.
      controller.dropError = fixedMoveReason(controller, payload.componentId, target);
      controller.emitChange("edit");
      return;
    }
    // No-op when an existing component is dropped onto its own current position.
    if (isOwnPlace(controller, payload.componentId, target)) {
      controller.dropError = undefined;
      return;
    }
    // The canvas measures the gap among the slot's children as they stand, the dragged one
    // still among them; the tree places it after taking it out (see moveIndexAfterRemoval).
    target.index = moveIndexAfterRemoval(controller, payload.componentId, target);
  }
  const intent = toDropIntent(payload, target);

  // The dropped component takes the selection with it. Moving the very component whose
  // edits are pending leaves nothing behind, so only a drop that lands the selection
  // somewhere else waits on the unsaved-changes prompt (`holdMoveUnlessClean`).
  const run: HeldRun = (follow) => {
    const target = { ...intent.target, parentId: follow(intent.target.parentId) };
    performDrop(
      controller,
      intent.kind === "move-existing"
        ? { ...intent, componentId: follow(intent.componentId), target }
        : { ...intent, target }
    );
  };
  if (intent.kind === "move-existing") {
    holdMoveUnlessClean(controller, intent.componentId, run);
  } else {
    holdUnlessClean(controller, "drop", run);
  }
}

/**
 * The node a dragged template stands for: a new one of its type, the dragged configuration (a
 * plain object, copied, keys the type's template declares) over the type's own. `undefined` when the payload names no type, a type
 * this builder does not offer, or the form's root type, which is never placed twice.
 */
export function templateFromDragged(controller: ControllerInternals, dragged: unknown): ComponentNode | undefined {
  const type = isRecord(dragged) ? (dragged as { type?: unknown }).type : undefined;
  if (typeof type !== "string" || type === "" || type === "form" || !offersType(controller, type)) {
    return undefined;
  }
  const node = controller.newNodeForType(type);
  const configuration = (dragged as { configuration?: unknown }).configuration;
  if (isRecord(configuration)) {
    // Only the keys the type's own template declares, as the palette writes them: a payload from
    // another page does not get to add configuration the type never had.
    const declared = (node.configuration ?? {}) as Record<string, unknown>;
    const kept: Record<string, unknown> = {};
    for (const key of Object.keys(declared)) {
      if (Object.prototype.hasOwnProperty.call(configuration, key)) {
        Object.defineProperty(kept, key, {
          value: structuredClone((configuration as Record<string, unknown>)[key]),
          enumerable: true,
          writable: true,
          configurable: true
        });
      }
    }
    node.configuration = { ...declared, ...kept };
  }
  return node;
}

/** Whether `type` is one the palette lists and the registry (when the builder has one) knows. */
export function offersType(controller: ControllerInternals, type: string): boolean {
  if (!controller.types.some((entry) => entry.type === type)) {
    return false;
  }
  if (!controller.componentRegistry) {
    return true;
  }
  try {
    controller.componentRegistry.resolve(type);
    return true;
  } catch {
    return false;
  }
}

/** Places the drop; whether it landed (a refusal sets {@link dropError}, and so does a move that leaves a rule reading what no field stores). */
export function performDrop(controller: ControllerInternals, intent: BuilderDropIntent): boolean {
  // What a new component arrives with is checked as an add's is; a move brings nothing new.
  const arriving =
    intent.kind === "insert-template"
      ? (subtreeSlotProblem(controller, intent.component) ?? growthProblem(controller, [intent.component], []))
      : undefined;
  const clash =
    arriving ??
    dataPathProblemAfter(controller, (tree) => {
      if (intent.kind === "move-existing") {
        tree.move(intent.componentId, intent.target.parentId, intent.target.slotId, intent.target.index);
      } else {
        tree.insert(intent.component, intent.target.parentId, intent.target.slotId, intent.target.index);
      }
    });
  if (clash) {
    controller.dropError = clash;
    controller.emitChange("edit");
    return false;
  }
  // A move that changes where the component's answers (or those under it) are stored, or the row
  // its rules read, is run as a data-key edit is: the moves announced, the rules that read a
  // row's field following, in the same step of the history.
  let moved: RenameStep | undefined;
  let unownedBefore: readonly UnownedRead[] = [];
  try {
    if (intent.kind === "move-existing" && movesPlaces(controller, intent)) {
      unownedBefore = unownedReads(controller);
      moved = executeMovingData(
        controller,
        new MoveComponentCommand(
          controller.editor.componentTree(),
          intent.componentId,
          intent.target.parentId,
          intent.target.slotId,
          intent.target.index,
          controller.resolver
        )
      );
    } else {
      applyDropIntent(controller.editor, intent, controller.resolver);
    }
  } catch (error) {
    controller.dropError =
      error instanceof Error ? error.message : controller.builderWords().text("controller.notAllowed");
    controller.emitChange("edit");
    return false;
  }
  controller.dropError = undefined;
  if (moved) {
    warnOfUnownedReads(controller, unownedBefore);
  }
  controller.setSelection(intent.kind === "insert-template" ? intent.component.id : intent.componentId);
  const reason = intent.kind === "insert-template" ? "add" : "move";
  // Heard inside the step a move of data opened, so a follow-up made as it is heard joins it.
  if (moved) {
    moved.join(() => controller.emitChange(reason));
  } else {
    controller.emitChange(reason);
  }
  return true;
}

/** The rule an unowned read is in, as a text to compare by. */
const ruleOfRead = (read: UnownedRead): string => `${read.componentId}:${read.key}`;

/**
 * Says on the canvas ({@link BuilderController.dropError}) that the move just made leaves a rule
 * reading a value no component stores: a field that went into a data grid, read by a rule outside
 * it. With a calculation or a default the form no longer opens; any other rule never has an answer
 * to read. The move stands. `before` are the reads the form had already.
 */
function warnOfUnownedReads(controller: ControllerInternals, before: readonly UnownedRead[]): void {
  const known = new Set(before.map(ruleOfRead));
  sayMoveWarning(
    controller,
    findUnownedReads(controller).filter((read) => !known.has(ruleOfRead(read)))
  );
}

/** The first of `reads` said in full, with how many more there are (each component's notes say its own); nothing for none. */
function sayMoveWarning(controller: ControllerInternals, reads: readonly UnownedRead[]): void {
  const [first, ...more] = reads;
  if (first === undefined) {
    controller.moveWarning = undefined;
    controller.dropError = undefined;
    return;
  }
  const said = unownedReadMessage(controller, first);
  const message =
    more.length === 0 ? said : `${said} ${controller.builderWords().plural("controller.moreUnread", more.length)}`;
  controller.dropError = message;
  controller.moveWarning = { message, rules: new Set(reads.map(ruleOfRead)), opens: !reads.some(refusesForm) };
}

/** Brings the warning of {@link warnOfUnownedReads} up to date with the tree: off the canvas once no rule it was about reads such a value. */
export function settleMoveWarning(controller: ControllerInternals): void {
  const warning = controller.moveWarning;
  if (warning === undefined) {
    return;
  }
  if (controller.dropError !== warning.message) {
    // Something else is said there now, or nothing: the selection moved, another drop was made.
    controller.moveWarning = undefined;
    return;
  }
  sayMoveWarning(
    controller,
    unownedReads(controller).filter((read) => warning.rules.has(ruleOfRead(read)))
  );
}

/** Whether moving the component as `intent` says changes the data place of any component, or the row its rules read. */
function movesPlaces(
  controller: ControllerInternals,
  intent: Extract<BuilderDropIntent, { kind: "move-existing" }>
): boolean {
  const tree = controller.editor.componentTree();
  const before = dataPlacesOf(tree);
  const scratch = scratchTreeOf(controller.editor.snapshot());
  try {
    scratch.move(intent.componentId, intent.target.parentId, intent.target.slotId, intent.target.index);
  } catch {
    // Refused: the real attempt says why.
    return false;
  }
  const after = dataPlacesOf(scratch);
  return (
    [...before].some(([id, path]) => after.has(id) && after.get(id) !== path) ||
    !sameEntries(buildRowCollections(tree.getRoot()), buildRowCollections(scratch.getRoot()))
  );
}
