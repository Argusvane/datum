/**
 * The unsaved-changes guard: an action that would leave a draft or a leave guard's edits behind
 * is held until the prompt is answered, then saved, discarded or dropped. Kept apart from the
 * controller, which holds the drafts, the guards and the prompt the panels show.
 */
import type { ControllerInternals } from "./controller-internals.js";
import type { HeldActionKind, HeldRun, UnsavedChangesDecision, LeaveGuard } from "./controller-types.js";

/** The slot's guard alone, or the stack and the slot asked as one. */
export function guardInForce(controller: ControllerInternals): LeaveGuard | undefined {
  if (controller.stackedLeaveGuards.length === 0) {
    return controller.leaveGuard;
  }
  const all = (): LeaveGuard[] =>
    [...controller.stackedLeaveGuards].reverse().concat(controller.leaveGuard ? [controller.leaveGuard] : []);
  const holding = (): LeaveGuard[] => all().filter((guard) => guard.pending());
  return {
    pending: () => holding().length > 0,
    subject: () => (holding()[0] ?? all()[0]!).subject(),
    save: () => {
      for (const guard of holding()) {
        if (!guard.save()) {
          return false;
        }
      }
      return true;
    },
    discard: () => {
      for (const guard of holding()) {
        guard.discard();
      }
    }
  };
}

/**
 * Answers the prompt. `save` commits the draft and carries on with what was held — unless
 * the save is refused (an unusable id or class), in which case nothing moves and the
 * refusal shows where it always does. A Save that gives the component a new id carries the
 * held action to it under that id: a drop into it lands there, a move of it moves it.
 * `discard` throws the draft away and carries on. `stay` drops the held action: the author
 * is where they were, draft intact. A prompt held for a leave guard's edits is settled
 * through the guard the same way.
 */
export function answerUnsavedChangesPrompt(controller: ControllerInternals, decision: UnsavedChangesDecision): void {
  const held = controller.heldAction;
  if (!held) {
    return;
  }
  controller.heldAction = undefined;
  if (decision === "stay") {
    controller.emitChange("select");
    return;
  }
  if (held.prompt.external) {
    const guard = guardInForce(controller);
    if (decision === "discard") {
      guard?.discard();
    } else if (!guard?.save()) {
      controller.emitChange("select");
      return;
    }
    controller.emitChange("select");
    held.run((id) => id);
    return;
  }
  const from = held.prompt.componentId;
  const to = controller.drafts.get(from)?.id.trim();
  if (decision === "discard") {
    controller.discardDraft(from);
  } else if (!controller.commitDraft(from)) {
    return;
  }
  // A Save that renamed the component: what the action names by its old id it now finds under the new.
  const tree = controller.editor.componentTree();
  const renamed =
    decision === "save" && to !== undefined && to !== from && !tree.find(from) && tree.find(to) !== undefined;
  // Putting a panel away asks about the root's draft alone (`requestPanelLeave`): the
  // selection's draft stays on screen in the inspector, so the panel goes now.
  if (held.prompt.action === "panel") {
    held.run((id) => id);
    return;
  }
  // Back through the guard: the draft is settled, but a leave may still have a leave
  // guard's edits to ask about (a second prompt); anything else runs now.
  holdUnlessClean(controller, held.prompt.action, (follow) =>
    held.run((id) => follow(renamed && id === from ? to : id))
  );
}

/**
 * Runs `run` now, or holds it behind a prompt while the selection has unsaved edits. A
 * newer held action replaces an older one: the author's latest click is the one that counts.
 */
export function holdUnlessClean(
  controller: ControllerInternals,
  action: HeldActionKind,
  run: HeldRun,
  vanishing?: ReadonlySet<string>
): boolean {
  /*
   * Which drafts count depends on where the author is going.
   *
   * Moving around the tree — selecting, adding — only risks the *selection's* draft, since
   * that is what the inspector is showing and what disappears from view. The root's draft
   * is the Form panel's, and that panel stays where it is with its own Save and Cancel on
   * screen; asking about it every time a field is clicked would be a prompt about an edit
   * the author can still see.
   *
   * Leaving the builder takes both away, so it asks about the selection and then the root.
   *
   * A draft whose component the action itself takes away (`vanishing`: deleting the selected
   * component, or a container around it) is not asked about: it goes with the component, as
   * a draft goes when Undo takes its component away.
   */
  const subjects = action === "leave" ? [controller.selectedId, controller.rootId()] : [controller.selectedId];
  for (const subject of subjects) {
    if (subject !== undefined && !vanishing?.has(subject) && controller.hasPendingChanges(subject)) {
      controller.heldAction = { prompt: { componentId: subject, action }, run };
      controller.emitChange("select");
      return false;
    }
  }
  // Leaving also asks a mode's own editor (see LeaveGuard); an action on the tree does not.
  const guard = action === "leave" ? guardInForce(controller) : undefined;
  if (guard?.pending()) {
    const external = guard.subject();
    controller.heldAction = { prompt: { componentId: external.id, action, external }, run };
    controller.emitChange("select");
    return false;
  }
  controller.heldAction = undefined;
  run((id) => id);
  return true;
}

/** Forgets a held action once the draft it was waiting on is gone. */
export function releaseHeldAction(controller: ControllerInternals, componentId: string): void {
  if (controller.heldAction?.prompt.componentId === componentId) {
    controller.heldAction = undefined;
  }
}

/**
 * A move through the unsaved-edits guard, as a drop goes through it: moving the very component
 * whose edits are pending leaves nothing behind (it stays selected, its edits in the inspector),
 * so it runs at once, as a drag of it does; a move that lands another component takes the
 * selection away from those edits and waits on the prompt.
 */
export function holdMoveUnlessClean(controller: ControllerInternals, componentId: string, run: HeldRun): boolean {
  if (componentId === controller.selectedId) {
    run((id) => id);
    return true;
  }
  return holdUnlessClean(controller, "drop", run);
}
