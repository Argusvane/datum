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

export { hold, holds, newest, whileHeld, type HeldFact, type Ticket } from "../core/util/held.js";
import type { HeldFact } from "../core/util/held.js";

/**
 * The form a controller has loaded: another load, or another controller in its place, moves it.
 * (Each load is named by a token of its own, the one its remote pictures are agreed to under.)
 */
export function formLoad(controller: () => { remoteLoadToken(): string } | undefined): HeldFact {
  return () => controller()?.remoteLoadToken();
}
