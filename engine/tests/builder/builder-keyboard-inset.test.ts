import { describe, expect, it } from "vitest";

import {
  keyboardBand,
  keyboardInset,
  type ViewportFacts
} from "../../form-engine/builder/web-component/shell/keyboard-inset-model.js";

/**
 * Where the on-screen keyboard leaves room: the band of the layout viewport still in view, and
 * how far a sheet pinned to the builder's bottom rises to sit on the keyboard.
 */

const view = (layoutHeight: number, visualHeight: number, visualTop = 0, scale = 1): ViewportFacts => ({
  layoutHeight,
  visualTop,
  visualHeight,
  scale
});

describe("the band in view above the keyboard", () => {
  it("is nothing when the visual viewport is as tall as the layout viewport", () => {
    expect(keyboardBand(view(640, 640))).toBeUndefined();
    // Taller, as when a phone's address bar slides away: still no keyboard.
    expect(keyboardBand(view(640, 696))).toBeUndefined();
  });

  it("is nothing for a pinch zoom, which shrinks the visual viewport by its scale", () => {
    expect(keyboardBand(view(640, 320, 100, 2))).toBeUndefined();
  });

  it("is nothing where nothing was measured", () => {
    expect(keyboardBand(view(0, 0))).toBeUndefined();
    expect(keyboardBand(view(640, 0))).toBeUndefined();
    expect(keyboardBand(view(Number.NaN, 380))).toBeUndefined();
  });

  it("ignores less than a pixel, which is rounding", () => {
    expect(keyboardBand(view(640, 639.5))).toBeUndefined();
  });

  it("runs from the visual viewport's top to its bottom when a keyboard takes the bottom", () => {
    expect(keyboardBand(view(640, 380))).toEqual({ top: 0, bottom: 380 });
    // The browser scrolled the visual viewport down to show the focused box.
    expect(keyboardBand(view(640, 380, 120))).toEqual({ top: 120, bottom: 500 });
  });

  it("counts a keyboard under a pinch zoom by the zoomed height", () => {
    // Half the layout viewport is under the keyboard, at twice the scale.
    expect(keyboardBand(view(640, 160, 40, 2))).toEqual({ top: 40, bottom: 200 });
  });
});

describe("the sheet's inset above the keyboard", () => {
  it("is nothing without a keyboard", () => {
    expect(keyboardInset(view(640, 640), { top: 0, bottom: 640 })).toBeUndefined();
  });

  it("lifts a builder that fills the window by the keyboard's height, leaving it what is in view", () => {
    // 360 by 640 with a keyboard of 260.
    expect(keyboardInset(view(640, 380), { top: 0, bottom: 640 })).toEqual({ inset: 260, room: 380 });
  });

  it("follows the visual viewport when the browser scrolled it down", () => {
    expect(keyboardInset(view(640, 380, 120), { top: 0, bottom: 640 })).toEqual({ inset: 140, room: 380 });
  });

  it("measures from the builder's own box when it does not fill the window", () => {
    // A builder from 100 to 600 in a 844 window, the keyboard over the bottom 340.
    expect(keyboardInset(view(844, 504), { top: 100, bottom: 600 })).toEqual({ inset: 96, room: 404 });
  });

  it("is nothing when the keyboard does not reach the builder", () => {
    expect(keyboardInset(view(844, 504), { top: 0, bottom: 480 })).toBeUndefined();
  });

  it("leaves no room, never less, when the keyboard covers the whole builder", () => {
    expect(keyboardInset(view(844, 300), { top: 400, bottom: 800 })).toEqual({ inset: 500, room: 0 });
  });

  it("rounds to whole pixels", () => {
    expect(keyboardInset(view(640, 380.4, 0.3), { top: 0.2, bottom: 640 })).toEqual({ inset: 259, room: 380 });
  });
});
