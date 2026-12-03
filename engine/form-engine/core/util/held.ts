/**
 * Work decided now and run later: behind a prompt, after a chunk or a file loads, after a host's
 * callback or a build. By the time it runs, what it was decided against may have moved on: a
 * newer request made, the element taken off the page, another form or runtime in its place. So
 * held work names the facts it was decided against when it is held, and runs only while every
 * one still reads the same:
 *
 * ```ts
 * const ticket = hold(newest(element, PRINT), holds(() => element.isConnected));
 * await load();
 * if (!ticket()) return;
 * ```
 *
 * A fact is a function that reads one thing (`() => runtime`). A newer request in the same slot
 * makes an older one's ticket fail ({@link newest}), so the latest request is the one that
 * counts; {@link holds} names a condition that must stay true. An async function asks the
 * ticket after each wait. The builder's own facts (`formLoad` and the shell's) are built on these.
 *
 * This module imports nothing, so every layer can reach it.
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
export function whileHeld<A extends unknown[]>(
  ticket: Ticket,
  run: (...args: A) => void,
  dropped?: () => void
): (...args: A) => void {
  return (...args) => (ticket() ? run(...args) : dropped?.());
}

/**
 * A fact that must be true: work held while it is false, or about to run once it has become
 * false, is dropped (`NaN` reads the same as nothing, itself included).
 */
export function holds(check: () => boolean): HeldFact {
  return () => check() || NaN;
}

const slots = new WeakMap<object, Map<unknown, object>>();

/**
 * A fact that the next request in `owner`'s `slot` changes: work held for an earlier request
 * there is dropped once a newer one is made. Asking it is itself a request, so calling it with
 * nothing held drops what was held there (an element leaving the page, say).
 */
export function newest(owner: object, slot: unknown): HeldFact {
  const held = slots.get(owner) ?? new Map<unknown, object>();
  const mine = {};
  slots.set(owner, held.set(slot, mine));
  return () => held.get(slot);
}
