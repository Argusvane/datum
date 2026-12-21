/**
 * A phone's sheets and the on-screen keyboard: while a sheet is up, the shell follows the visual
 * viewport (its resize and scroll) and, when the keyboard covers the bottom of the builder's box,
 * tells the sheets how far to rise and how much room is left in view, as two custom properties
 * on the wrap and a `data-keyboard` attribute (phone-styles.ts reads them). Every sheet reads the
 * same properties, so no panel has its own code for it. The height the author chose for a sheet
 * is not touched: a sheet taller than what is in view is only drawn shorter while the keyboard is
 * up, and is as it was when it goes. With no keyboard, no sheet, or no `visualViewport` (an older
 * browser, a test DOM), nothing is written.
 */
import { deepActiveElement as deepActiveIn } from "../../deep-active-element.js";
import { keyboardBand, keyboardInset, type ViewportFacts } from "./keyboard-inset-model.js";
import type { ShellInternals } from "./shell-internals.js";

const INSET = "--db-keyboard-inset";
const ROOM = "--db-keyboard-room";

/** The window's viewports, or `undefined` where there is no `visualViewport`. */
export function readViewport(): ViewportFacts | undefined {
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  if (!viewport) {
    return undefined;
  }
  return {
    // The layout viewport: the root's box (the window's height where nothing is laid out).
    layoutHeight: document.documentElement.clientHeight || window.innerHeight,
    visualTop: viewport.offsetTop,
    visualHeight: viewport.height,
    scale: viewport.scale
  };
}

/** Follows the keyboard while a sheet is up (`up`), and stops, clearing what it wrote, when none is. */
export function syncKeyboardInset(shell: ShellInternals, up: boolean): void {
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  if (!up || !viewport) {
    stopKeyboardInset(shell);
    return;
  }
  if (!shell.keyboardWatch) {
    const follow = (): void => applyKeyboardInset(shell);
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    shell.keyboardWatch = () => {
      viewport.removeEventListener("resize", follow);
      viewport.removeEventListener("scroll", follow);
    };
  }
  applyKeyboardInset(shell);
}

/** Takes the listeners off and the inset away (no sheet up, the builder leaving the page). */
export function stopKeyboardInset(shell: ShellInternals): void {
  shell.keyboardWatch?.();
  shell.keyboardWatch = undefined;
  const wrap = shell.wrapEl as HTMLElement | undefined;
  if (wrap?.hasAttribute("data-keyboard")) {
    wrap.removeAttribute("data-keyboard");
    wrap.style.removeProperty(INSET);
    wrap.style.removeProperty(ROOM);
  }
}

/** Measures the keyboard against the builder's box and writes the inset; keeps the box being typed in in view when it moved. */
function applyKeyboardInset(shell: ShellInternals): void {
  const wrap = shell.wrapEl;
  const view = readViewport();
  // The band first: with no keyboard the builder's box is not measured at all.
  const measured = view && keyboardBand(view) ? keyboardInset(view, wrap.getBoundingClientRect()) : undefined;
  const inset = measured ? `${measured.inset}px` : "";
  const room = measured ? `${measured.room}px` : "";
  if (wrap.style.getPropertyValue(INSET) === inset && wrap.style.getPropertyValue(ROOM) === room) {
    return;
  }
  if (!measured) {
    wrap.removeAttribute("data-keyboard");
    wrap.style.removeProperty(INSET);
    wrap.style.removeProperty(ROOM);
    return;
  }
  wrap.toggleAttribute("data-keyboard", true);
  wrap.style.setProperty(INSET, inset);
  wrap.style.setProperty(ROOM, room);
  // The sheet moved or got shorter: the box being typed in is brought back into its scroller's view.
  const focused = deepActiveIn(shell.rootNode) as Partial<HTMLElement> | null;
  focused?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
