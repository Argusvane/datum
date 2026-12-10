/** How a field reports that the person left it: shared by Datum's own fields and the bindings'. */
import type { FieldEvents } from "./contract.js";

/**
 * The controls whose `change` just committed and whose `blur` is still to come. Module scope, keyed
 * by element: a redraw between the two events (a browser runs microtasks between them) swaps in new
 * listeners, and a set made per draw would forget the change and check the field a second time.
 */
const settled = new WeakSet<EventTarget>();

/**
 * The listeners that report a field as left. A control's `change` (its value settled) commits;
 * the `blur` that follows commits only when no `change` just did, so a field left unedited still
 * runs the leave-field check (the form's `validateOn`) and one left after an edit runs it once.
 */
export function leaveListeners(on: FieldEvents): {
  change: (event: Event) => void;
  blur: (event: Event) => void;
  focus: (event: Event) => void;
} {
  return {
    change: (event) => {
      if (event.target) {
        settled.add(event.target);
      }
      on.commit();
    },
    blur: (event) => {
      if (event.target && settled.delete(event.target)) {
        return;
      }
      on.commit();
    },
    focus: (event) => {
      if (event.target) {
        settled.delete(event.target);
      }
    }
  };
}
