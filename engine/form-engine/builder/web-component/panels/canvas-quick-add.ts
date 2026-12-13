/**
 * The canvas's quick add: the + on a component's bottom edge (drawn by canvas-hooks.ts), the +
 * on the top edge of the first in a slot, A and the selection toolbar's Add after open a card of
 * the types that fit there (quick-add-card.ts). The card is a lazy chunk,
 * loaded on the first press of a +; a rejected load is forgotten, as the Move to… chunk's is, so
 * the next press asks again. Until it is in, nothing is open, and closing or syncing does nothing.
 */
import type { IconSet } from "../../../render/icons/icon-set.js";
import { formLoad, hold } from "../../held.js";
import { loadChunk } from "../../retrying-import.js";
import type { CanvasInternals } from "./canvas-shared.js";
import type { QuickAddAt } from "./quick-add-card.js";

type CardModule = typeof import("./quick-add-card.js");

const cardChunk = { fetch: () => import("./quick-add-card.js") };
let card: CardModule | undefined;

/** A press on a + (or A, or Add after): the card for that place, opened or (open already) closed. */
export function toggleQuickAdd(
  canvas: CanvasInternals,
  at: QuickAddAt,
  anchor: HTMLElement,
  icons: IconSet,
  returnTo?: HTMLElement
): void {
  if (card) {
    card.toggleQuickAdd(canvas, at, anchor, icons, returnTo);
    return;
  }
  // Asked of the canvas as it stood: another form loaded or Try it turned on while the chunk came, and the ask is dropped.
  const ticket = hold(
    formLoad(() => canvas.ctrl),
    () => canvas.previewing
  );
  void loadChunk(cardChunk).then(
    (module) => {
      card = module;
      if (ticket() && anchor.isConnected) {
        module.toggleQuickAdd(canvas, at, anchor, icons, returnTo);
      }
    },
    (error: unknown) => console.warn("datum-builder: the quick add chunk did not load.", error)
  );
}

/** Whether the card is open on this canvas. */
export function quickAddOpen(canvas: CanvasInternals): boolean {
  return card?.quickAddOpen(canvas) ?? false;
}

/** Puts the card away; `restoreFocus` returns focus to the canvas page. */
export function closeQuickAdd(canvas: CanvasInternals, restoreFocus: boolean): void {
  card?.closeQuickAdd(canvas, restoreFocus);
}

/** After the canvas draws: the card goes when its component or its + is gone, or the form is tried. */
export function syncQuickAdd(canvas: CanvasInternals): void {
  card?.syncQuickAdd(canvas);
}
