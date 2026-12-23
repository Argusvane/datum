/**
 * The mark on the shell's wrap while focus that fell to the page rests there (see the shell's
 * `fallen-focus.ts`). Focus there is on nothing in particular: code that gives focus a place once
 * it has fallen reads it as fallen still.
 */
export const RESTING_FOCUS = "data-focus-resting";

/** Whether `active` is where fallen focus rests, and so on nothing of the author's. */
export function focusRests(active: Element | null | undefined): boolean {
  return active?.hasAttribute(RESTING_FOCUS) === true;
}
