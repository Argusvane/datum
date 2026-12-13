/**
 * The selection toolbar's place on a desktop canvas: attached to the selected component, over
 * its top end corner, at one size whatever the zoom (it is drawn over the canvas, not in the
 * sheet). Where there is no room above the component, the bar holds to the canvas's top edge
 * (under the sheet's own row when it shows); a component scrolled out below leaves it on the
 * bottom edge, so the bar is always in view and the keyboard never loses it.
 *
 * The bar is measured, so it is placed again whenever what it hangs on moves: after a draw, a
 * repaint of the form, a scroll of the page, a pan or zoom, and a resize of the pane or the form.
 * A frame's worth of asks is one reading. The phone keeps its bar across the bottom: nothing here.
 */
import type { CanvasInternals } from "./canvas-shared.js";

/** Between the bar and the component, and the bar and the canvas's edges. */
const BAR_GAP = 6;
const EDGE_GAP = 12;

interface Placing {
  frame?: number | undefined;
  observer?: ResizeObserver;
  observed?: readonly Element[];
}

const placing = new WeakMap<CanvasInternals, Placing>();

function placingOf(canvas: CanvasInternals): Placing {
  let state = placing.get(canvas);
  if (!state) {
    state = {};
    placing.set(canvas, state);
  }
  return state;
}

/** A component's box on the canvas, its `.db-node`, by id (ids are compared, not put in a selector). */
export function nodeBox(canvas: CanvasInternals, componentId: string): HTMLElement | undefined {
  return [...(canvas.previewRoot()?.querySelectorAll<HTMLElement>(".db-node[data-component-id]") ?? [])].find(
    (node) => node.dataset.componentId === componentId
  );
}

/** Places the bar at the next frame: however often it is asked in one, it is read once. */
export function queueSelectionPlace(canvas: CanvasInternals): void {
  const state = placingOf(canvas);
  if (state.frame !== undefined) {
    return;
  }
  if (typeof requestAnimationFrame === "undefined") {
    placeSelectionBar(canvas);
    return;
  }
  state.frame = requestAnimationFrame(() => {
    state.frame = undefined;
    placeSelectionBar(canvas);
  });
}

/** Places the bar now, over the selected component's top end corner, kept inside the canvas. */
export function placeSelectionBar(canvas: CanvasInternals): void {
  const zone = canvas.root.querySelector<HTMLElement>("[data-selection-zone]");
  const pane = canvas.root.querySelector<HTMLElement>(".panel--canvas");
  const bar = zone?.querySelector<HTMLElement>("[data-selection-bar]");
  const selected = canvas.ctrl?.selectedComponentId();
  if (!zone || !pane || !bar || zone.hidden || canvas.hasAttribute("data-phone") || selected === undefined) {
    return;
  }
  const box = nodeBox(canvas, selected);
  if (!box) {
    return;
  }
  const paneBox = pane.getBoundingClientRect();
  const zoneBox = zone.getBoundingClientRect();
  const node = box.getBoundingClientRect();
  const height = bar.offsetHeight;
  // Across: from the zone's end edge in to the component's, never so far the bar leaves the zone.
  const rtl = getComputedStyle(zone).direction === "rtl";
  const inset = rtl ? node.left - zoneBox.left : zoneBox.right - node.right;
  const end = Math.min(Math.max(0, inset), Math.max(0, zoneBox.width - bar.offsetWidth));
  // Down: above the component, held between the sheet's row (or the top edge) and the bottom edge.
  const row = canvas.root.querySelector<HTMLElement>("[data-canvas-bar-zone]");
  const low = row && !row.hidden ? row.getBoundingClientRect().bottom - paneBox.top + BAR_GAP : EDGE_GAP;
  const high = Math.max(low, paneBox.height - height - EDGE_GAP);
  const wanted = node.top - paneBox.top - height - BAR_GAP;
  const top = Math.min(Math.max(low, wanted), high);
  zone.style.setProperty("--selection-top", `${Math.round(top)}px`);
  zone.style.setProperty("--selection-end", `${Math.round(end)}px`);
  // Held to the top edge, the bar's tips open below it, not into the row above.
  zone.toggleAttribute("data-held", wanted < low);
}

/** Watches the pane (a drawer opening) and the form (its height) so a resize places the bar again; jsdom has none. */
export function observeSelectionPlace(canvas: CanvasInternals): void {
  if (typeof ResizeObserver === "undefined") {
    return;
  }
  const watched = [canvas.root.querySelector(".panel--canvas"), canvas.rendererEl].filter(
    (element): element is Element => element !== null && element !== undefined
  );
  const state = placingOf(canvas);
  if (state.observed?.length === watched.length && state.observed.every((element, at) => element === watched[at])) {
    return;
  }
  state.observer ??= new ResizeObserver(() => queueSelectionPlace(canvas));
  state.observer.disconnect();
  state.observed = watched;
  for (const element of watched) {
    state.observer.observe(element);
  }
}
