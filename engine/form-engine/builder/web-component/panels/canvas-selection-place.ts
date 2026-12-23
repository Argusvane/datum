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
 *
 * A narrow component's bar sits over the gap above it, where the quick add's + of the component
 * before it is drawn (and its own + before it, the first in its slot). A + the bar would cover is
 * moved along its edge to just short of the bar, toward the start, kept inside the canvas's room
 * (out from under the strip and the drawers), so the bar never hides half of it.
 */
import type { CanvasInternals } from "./canvas-shared.js";

/** Between the bar and the component, and the bar and the canvas's edges. */
const BAR_GAP = 6;
const EDGE_GAP = 12;

/** The quick add's +: its size, its centre's distance off the box's edge, and its inset when slid to the start. */
const PLUS_SIZE = 24;
const PLUS_OFF = 8;
const PLUS_START = 12;
/** The marks styles.ts moves a + by, each with the property that says where to (px from the box's left). */
const PLUS_AFTER = "data-db-plus-start";
const PLUS_BEFORE = "data-db-plus-before-start";
const PLUS_AT: Record<string, string> = { [PLUS_AFTER]: "--plus-x", [PLUS_BEFORE]: "--plus-before-x" };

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
  return [...(canvas.rendererEl?.shadowRoot?.querySelectorAll<HTMLElement>(".db-node[data-component-id]") ?? [])].find(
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
    slidePluses(canvas, []);
    return;
  }
  const box = nodeBox(canvas, selected);
  if (!box) {
    slidePluses(canvas, []);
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
  const barTop = paneBox.top + top;
  const barLeft = rtl ? zoneBox.left + end : zoneBox.right - end - bar.offsetWidth;
  const room = (canvas.root.querySelector<HTMLElement>("[data-canvas-room]") ?? pane).getBoundingClientRect();
  slidePluses(
    canvas,
    coveredPluses(
      canvas,
      box,
      { left: barLeft, right: barLeft + bar.offsetWidth, top: barTop, bottom: barTop + height },
      rtl,
      room
    )
  );
}

interface Span {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Whether a + centred at (x, y) would fall under the bar. */
function under(bar: Span, x: number, y: number): boolean {
  const half = PLUS_SIZE / 2;
  return x + half > bar.left && x - half < bar.right && y + half > bar.top && y - half < bar.bottom;
}

/** Where a box's + sits across: centred, or a container's at its start, a step along for each container it is in (styles.ts draws the same). */
function plusAcross(node: HTMLElement, rect: DOMRect, rtl: boolean): number {
  if (!node.classList.contains("db-node--container")) {
    return rect.left + rect.width / 2;
  }
  let depth = 0;
  for (
    let around = node.parentElement?.closest(".db-node--container");
    around && depth < 2;
    around = around.parentElement?.closest(".db-node--container")
  ) {
    depth += 1;
  }
  const inset = PLUS_START + depth * (PLUS_SIZE + 8) + PLUS_SIZE / 2;
  return rtl ? rect.right - inset : rect.left + inset;
}

type Covered = [box: HTMLElement, mark: string, at: number];

/**
 * Where a covered + goes instead, in px from its box's left as the box draws it (a zoomed sheet
 * is scaled): just short of the bar toward the start, inside the box and the room. Undefined when
 * there is no such place (the bar spans the room), so the + stays where it is.
 */
function movedTo(node: HTMLElement, rect: DOMRect, bar: Span, rtl: boolean, room: Span): number | undefined {
  const half = PLUS_SIZE / 2;
  const x = rtl
    ? Math.min(Math.max(bar.right + PLUS_OFF + half, rect.left + half), rect.right - half, room.right - half)
    : Math.max(Math.min(bar.left - PLUS_OFF - half, rect.right - half), rect.left + half, room.left + half);
  if (x + half > bar.left && x - half < bar.right) {
    return undefined;
  }
  const scale = rect.width > 0 ? node.offsetWidth / rect.width : 1;
  return Math.round((x - rect.left) * scale);
}

/**
 * The +s the bar would cover, each with where it goes instead: the selected box's own + before
 * it, and the + after each box that ends just above it (the one before it in reading order and
 * those it closes). Those in a row laid side by side have theirs on the end edge, clear of the gap: skipped.
 */
function coveredPluses(canvas: CanvasInternals, box: HTMLElement, bar: Span, rtl: boolean, room: Span): Covered[] {
  const covered: Covered[] = [];
  const cover = (node: HTMLElement, rect: DOMRect, mark: string): void => {
    const at = movedTo(node, rect, bar, rtl, room);
    if (at !== undefined) {
      covered.push([node, mark, at]);
    }
  };
  const rect = box.getBoundingClientRect();
  if (
    box.querySelector(":scope > [data-db-add-before]") &&
    under(bar, plusAcross(box, rect, rtl), rect.top - PLUS_OFF)
  ) {
    cover(box, rect, PLUS_BEFORE);
  }
  const nodes = [
    ...(canvas.rendererEl?.shadowRoot?.querySelectorAll<HTMLElement>(".db-node[data-component-id]") ?? [])
  ];
  let before: HTMLElement | undefined;
  for (let at = nodes.indexOf(box) - 1; at >= 0; at--) {
    if (!nodes[at]!.contains(box)) {
      before = nodes[at];
      break;
    }
  }
  for (
    let node = before;
    node && !node.contains(box);
    node = node.parentElement?.closest<HTMLElement>(".db-node") ?? undefined
  ) {
    if (node.parentElement?.closest("[data-axis]")?.getAttribute("data-axis") === "horizontal") {
      continue;
    }
    const nodeRect = node.getBoundingClientRect();
    if (under(bar, plusAcross(node, nodeRect, rtl), nodeRect.bottom + PLUS_OFF)) {
      cover(node, nodeRect, PLUS_AFTER);
    }
  }
  return covered;
}

/** Moves the covered +s to their new place, and lets every other go back. */
function slidePluses(canvas: CanvasInternals, covered: readonly Covered[]): void {
  const root = canvas.rendererEl?.shadowRoot;
  for (const node of root?.querySelectorAll<HTMLElement>(`[${PLUS_AFTER}], [${PLUS_BEFORE}]`) ?? []) {
    for (const name of [PLUS_AFTER, PLUS_BEFORE]) {
      if (node.hasAttribute(name) && !covered.some(([box, mark]) => box === node && mark === name)) {
        node.removeAttribute(name);
        node.style.removeProperty(PLUS_AT[name]!);
      }
    }
  }
  for (const [node, name, at] of covered) {
    node.setAttribute(name, "");
    node.style.setProperty(PLUS_AT[name]!, `${at}px`);
  }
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
