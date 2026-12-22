/**
 * The question Escape puts over a panel's unapplied changes ("Discard changes?", drawn by
 * `discardChangesPromptHtml`), for each panel that asks it: the inspector and the Header & footer
 * panel. Here is what the question is, when it still stands, which of its buttons a click
 * answers, and where focus goes once it is answered; each panel keeps its own discard (the
 * inspector also drops its working copies) and its own way to the control Escape was pressed on.
 */
import { formLoad, hold, type Ticket } from "../../held.js";
import { selectListOpen } from "./menu-keys.js";

/** What a question needs of the controller: the form it has loaded, and whether a draft holds changes. */
interface DiscardController {
  remoteLoadToken(): string;
  hasPendingChanges(componentId: string): boolean;
}

/**
 * Escape's question while it is up: the component whose draft it asks about, the control Escape
 * was pressed on (focus goes back there on either answer), and what it was asked on (the form
 * under the panel and the panel's subject).
 */
export interface DiscardQuestion<Focus> {
  readonly subjectId: string;
  readonly focus: Focus | undefined;
  readonly held: Ticket;
}

/** The question about `subjectId`'s draft, asked on the form `controller` has loaded and the subject `subject` reads. */
export function discardQuestion<Focus>(
  subjectId: string,
  focus: Focus | undefined,
  controller: () => DiscardController | undefined,
  subject: () => string | undefined
): DiscardQuestion<Focus> {
  return { subjectId, focus, held: hold(formLoad(controller), subject) };
}

/** Whether the question is still about `subjectId`: the panel shows that component, on the form it was asked on. */
export function discardAsksAbout(asked: DiscardQuestion<unknown>, subjectId: string | undefined): boolean {
  return subjectId !== undefined && asked.subjectId === subjectId && asked.held();
}

/**
 * Whether the question still stands at a paint: it is about the subject the panel shows, on the
 * same form, the subject's draft still holds changes, and no other prompt is up (it yields to them).
 */
export function discardStands(
  asked: DiscardQuestion<unknown>,
  controller: DiscardController,
  subjectId: string | undefined,
  otherPromptUp: boolean
): boolean {
  return !otherPromptUp && discardAsksAbout(asked, subjectId) && controller.hasPendingChanges(subjectId!);
}

/**
 * Whether an Escape may ask: one something already used is left alone, and so is one closing a
 * select's open list (not taken either, which would keep the list open).
 */
export function escapeMayAsk(event: KeyboardEvent): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !selectListOpen(event.target);
}

/** Which of the question's buttons a click landed on, if any: Keep editing or Discard. */
export function discardAnswerOf(target: EventTarget | null): "keep" | "discard" | undefined {
  // Read by shape, not `instanceof Element`: the target may come from another window's DOM.
  const closest = (target as Partial<Element> | null)?.closest;
  const button =
    typeof closest === "function" ? closest.call(target, "[data-discard-keep], [data-discard-confirm]") : null;
  if (!button) {
    return undefined;
  }
  return button.hasAttribute("data-discard-confirm") ? "discard" : "keep";
}

/**
 * After an answer's repaint, once focus was given back to the control Escape was pressed on: when
 * it has nowhere to be (a control with no key to be found by, one the discard took away, or the
 * dialog the repaint removed), the panel's first tab takes it, else `otherwise`.
 */
export function focusAfterAnswer(root: ShadowRoot, otherwise?: () => void): void {
  const active = root.activeElement;
  if (active && !active.closest("dialog")) {
    return;
  }
  const tab = root.querySelector<HTMLElement>('.inspector-tablist [role="tab"]');
  if (tab) {
    tab.focus();
  } else {
    otherwise?.();
  }
}
