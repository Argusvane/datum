/**
 * The keys of the builder's vertical menus (the chrome panel's ⋯, the inspector's, the file and document menus,
 * the tests panel's Add step, Print's Insert, the formula box's helper menus): where the arrows, Home and End move focus, and
 * which of a menu's items they can land on. Each menu keeps its own listeners, its own Escape and
 * Tab, and its own open and closed state.
 */

/**
 * Where a walking key moves focus in a vertical list of `length` items from index `at`: Down and
 * Up step and wrap, Home and End jump. From outside the items (`at < 0`) Down goes to the first
 * and Up to the last. `undefined` for any other key, or when there are no items.
 */
export function rovingIndex(key: string, at: number, length: number): number | undefined {
  if (length <= 0) {
    return undefined;
  }
  switch (key) {
    case "ArrowDown":
      return at < 0 ? 0 : (at + 1) % length;
    case "ArrowUp":
      return at < 0 ? length - 1 : (at - 1 + length) % length;
    case "Home":
      return 0;
    case "End":
      return length - 1;
    default:
      return undefined;
  }
}

/** Which end of its menu a key on the menu's button opens it at: Down the first item, Up the last; `undefined` for any other key. */
export function menuEndFor(key: string): "first" | "last" | undefined {
  if (key === "ArrowDown") {
    return "first";
  }
  return key === "ArrowUp" ? "last" : undefined;
}

/** Moves focus among `items` for a walking key ({@link rovingIndex}, from the event's target); whether the key was one. */
export function walkMenu(event: KeyboardEvent, items: readonly HTMLElement[]): boolean {
  const next = rovingIndex(event.key, items.indexOf(event.target as HTMLElement), items.length);
  if (next === undefined) {
    return false;
  }
  event.preventDefault();
  items[next]?.focus();
  return true;
}

/** Every kind of item a menu holds: one that does something, one that is ticked, one of an either-or. For {@link menuItemsOf}. */
export const ANY_MENU_ITEM = "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]";

/**
 * A menu's items a key can land on, in order: not `hidden` (itself or an ancestor inside the
 * menu), not `disabled`. An `aria-disabled` item stays reachable, as in the toolbars
 * (toolbar-roving.ts): it is announced as unavailable rather than skipped.
 */
export function menuItemsOf(menu: ParentNode | null | undefined, selector = "[role=menuitem]"): HTMLElement[] {
  if (!menu) {
    return [];
  }
  return [...menu.querySelectorAll<HTMLElement>(selector)].filter(
    (item) => !item.hasAttribute("disabled") && !hiddenWithin(item, menu)
  );
}

/**
 * Whether `target` is a select with its list of choices open (`:open`). A browser that draws the
 * list itself sends the Escape that closes it to the page, where a panel must leave it to the
 * list. A DOM that does not know the pseudo-class (jsdom) has no list to open.
 */
export function selectListOpen(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLSelectElement)) {
    return false;
  }
  try {
    return target.matches(":open");
  } catch {
    return false;
  }
}

/** Whether `item`, or an element between it and `menu`, carries `hidden`. */
function hiddenWithin(item: Element, menu: ParentNode): boolean {
  for (let at: Element | null = item; at && at !== menu; at = at.parentElement) {
    if (at.hasAttribute("hidden")) {
      return true;
    }
  }
  return false;
}
