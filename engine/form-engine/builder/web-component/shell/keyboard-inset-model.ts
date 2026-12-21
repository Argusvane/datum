/**
 * Where the on-screen keyboard leaves room, as arithmetic with no DOM: for a phone's sheets
 * (keyboard-inset.ts) and the builder's modal dialogs (modal-place.ts).
 *
 * A phone's keyboard shrinks the visual viewport, the part of the page in view, and leaves the
 * layout viewport, which fixed and absolute boxes are laid out against, as it was (iOS Safari, and
 * Chrome on Android by default). So a sheet pinned to the bottom of the builder's box sits under
 * the keyboard. What is in view is the visual viewport's band, in the layout viewport's
 * coordinates (those `getBoundingClientRect` gives): from its `offsetTop` to `offsetTop + height`.
 * A browser that shrinks the layout viewport with the keyboard leaves the two the same height,
 * and then there is nothing to do.
 */

/** The two viewports, in CSS px: the layout viewport's height, and the visual viewport's top, height and scale. */
export interface ViewportFacts {
  layoutHeight: number;
  visualTop: number;
  visualHeight: number;
  scale: number;
}

/** A vertical span in the layout viewport's coordinates (px). */
export interface VerticalBand {
  top: number;
  bottom: number;
}

/** How far a box pinned to the builder's bottom rises to sit above the keyboard, and the height of the builder still in view (px). */
export interface KeyboardInset {
  inset: number;
  room: number;
}

/** A visual viewport less than this short of the layout viewport (px) is rounding, not a keyboard. */
export const KEYBOARD_MIN_PX = 1;

/**
 * The band of the layout viewport left in view above the on-screen keyboard, or `undefined` when
 * the visual viewport is as tall as the layout viewport (no keyboard) or nothing was measured.
 * A pinch zoom shrinks the visual viewport by its scale and is not a keyboard.
 */
export function keyboardBand(view: ViewportFacts): VerticalBand | undefined {
  const scale = view.scale > 0 ? view.scale : 1;
  if (!(view.layoutHeight > 0) || !(view.visualHeight > 0)) {
    return undefined;
  }
  if (view.layoutHeight - view.visualHeight * scale < KEYBOARD_MIN_PX) {
    return undefined;
  }
  return { top: view.visualTop, bottom: view.visualTop + view.visualHeight };
}

/**
 * How far what is pinned to the bottom of `box` (the builder's) must rise for its bottom to sit
 * on the keyboard, and how much of the box is in view above it, rounded to whole pixels; or
 * `undefined` when there is no keyboard or it does not reach the box.
 */
export function keyboardInset(view: ViewportFacts, box: VerticalBand): KeyboardInset | undefined {
  const band = keyboardBand(view);
  if (!band) {
    return undefined;
  }
  const inset = Math.round(box.bottom - band.bottom);
  if (inset <= 0) {
    return undefined;
  }
  const room = Math.max(0, Math.round(band.bottom - Math.max(box.top, band.top)));
  return { inset, room };
}
