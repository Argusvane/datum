/**
 * Work the builder decides now and runs later: behind the unsaved-edits prompt or another
 * question, after a chunk or a file loads, after a host's callback. By the time it runs the
 * author may have moved on, the host may have taken the mode or workspace away, loaded another
 * form, or taken the builder off the page. So held work names the facts it was decided against
 * when it is held, and runs only while every one still reads the same:
 *
 * ```ts
 * const ticket = hold(shellDom(shell), registered(shell, mode));
 * controller.requestLeave(whileHeld(ticket, () => documents.remove(id)));
 * ```
 *
 * A fact is a function that reads one thing (`() => shell.domGeneration`); the builder's own
 * are named for what they read (`shellDom`, `registered`, `formLoad`, `newest`). A newer
 * request in the same slot makes an older one's ticket fail ({@link newest}), so the author's
 * latest click is the one that counts, and a fact that reads whether the element is on the page
 * drops everything held across a disconnect. An async function asks the ticket after each wait:
 * `if (!ticket()) return;`.
 */

/** One thing held work depends on, read when the work is held and again before it runs. */
export type HeldFact = () => unknown;

/** Whether every fact the work was held against still reads as it did. */
export type Ticket = () => boolean;

/** Reads each fact now: the ticket answers whether each still reads the same. */
export function hold(...facts: HeldFact[]): Ticket {
  const seen = facts.map((fact) => fact());
  return () => facts.every((fact, at) => fact() === seen[at]);
}

/** `run`, run only while `ticket` holds; otherwise the work is dropped and `dropped` runs, when given. */
export function whileHeld<A extends unknown[]>(ticket: Ticket, run: (...args: A) => void, dropped?: () => void): (...args: A) => void {
  return (...args) => (ticket() ? run(...args) : dropped?.());
}

/**
 * A fact that must be true: work held while it is false, or about to run once it has become
 * false, is dropped (`NaN` reads the same as nothing, itself included).
 */
export function holds(check: () => boolean): HeldFact {
  return () => check() || NaN;
}

/**
 * The form a controller has loaded: another load, or another controller in its place, moves it.
 * (Each load is named by a token of its own, the one its remote pictures are agreed to under.)
 */
export function formLoad(controller: () => { remoteLoadToken(): string } | undefined): HeldFact {
  return () => controller()?.remoteLoadToken();
}

const slots = new WeakMap<object, Map<unknown, object>>();

/**
 * A fact that the next request in `owner`'s `slot` changes: work held for an earlier request
 * there is dropped once a newer one is made.
 */
export function newest(owner: object, slot: unknown): HeldFact {
  const held = slots.get(owner) ?? new Map<unknown, object>();
  const mine = {};
  slots.set(owner, held.set(slot, mine));
  return () => held.get(slot);
}
