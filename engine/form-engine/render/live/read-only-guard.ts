/**
 * The read-only guard a binding gives the fields it draws with a component that acts in its own
 * handlers (a dropdown's list, a radio item's click on its label): `FieldAdapter.guard`. The
 * renderer's own guard (guards.ts) knows native radios, checkboxes and selects only.
 */

/** What changes a component: the pointer, the keys, and text put in without a key (a paste from the menu, a drop). */
const EVENTS = ["mousedown", "click", "keydown", "beforeinput"];

/**
 * Refuses the pointer, the keys and the typing that reach a component named in `tags` while the
 * field is read-only, before the component hears them; Tab still moves on. It reads the
 * `data-readonly` the renderer sets on the wrapper.
 */
export function readOnlyGuard(...tags: string[]): (field: HTMLElement) => () => void {
  return (field) => {
    const refuse = (event: Event): void => {
      const { key } = event as KeyboardEvent;
      if (
        field.dataset["readonly"] === "true" &&
        key !== "Tab" &&
        key !== "Shift" &&
        event.composedPath().some((node) => tags.includes((node as Element).localName))
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    for (const type of EVENTS) {
      field.addEventListener(type, refuse, true);
    }
    return () => {
      for (const type of EVENTS) {
        field.removeEventListener(type, refuse, true);
      }
    };
  };
}
