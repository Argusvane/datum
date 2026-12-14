/**
 * The canvas's view of the sheet: its zoom (the bar's steps, Fit and the auto-fit of a fixed
 * sheet wider than the page), the hand that moves it, a phone's pinch and the grips that set its
 * width, with the bar's zoom readout. The canvas keeps its public zoom and pan seams and calls
 * these, handing itself over as a {@link CanvasInternals}; the state they read and write (the
 * zoom, the offset, the drags in flight) is the canvas's.
 */
import { closeQuickAdd } from "./canvas-quick-add.js";
import { queueSelectionPlace } from "./canvas-selection-place.js";
import { writeText, type CanvasInternals } from "./canvas-shared.js";
import { syncCanvasBarShown } from "./canvas-bar.js";

/**
 * The canvas's zoom (the journey map's steps): a step multiplies or divides by 1.25,
 * between a quarter and twice the size. Fit shows the whole sheet in the page, never above 100%.
 */
export const CANVAS_ZOOM_STEP = 1.25;
const CANVAS_ZOOM_MIN = 0.25;
export const CANVAS_ZOOM_MAX = 2;
/** The most a surface that zooms itself (the PDF's pages) is zoomed by the bar: its viewer holds the same. */
const SURFACE_ZOOM_MAX = 8;
/** How far a press moves before it is a pan, not a click; how much of the sheet a pan keeps in view; one Shift+arrow step. */
const PAN_SLOP = 4;
const PAN_KEEP = 96;
export const PAN_STEP = 48;

export interface PanRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function panTo(canvas: CanvasInternals, x: number, y: number): void {
  const range = panRange(canvas);
  canvas.panX = range ? Math.min(range.maxX, Math.max(range.minX, x)) : x;
  canvas.panY = range ? Math.min(range.maxY, Math.max(range.minY, y)) : y;
  applyPan(canvas);
}

/**
 * How far the sheet may move: always some of it left in the page, so it can never be lost
 * off an edge. `undefined` where nothing is measured (no layout yet), when any offset goes.
 */
function panRange(canvas: CanvasInternals): PanRange | undefined {
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
  if (!surface || !page) {
    return undefined;
  }
  const sheet = surface.getBoundingClientRect();
  const room = page.getBoundingClientRect();
  if (sheet.width === 0 || room.width === 0) {
    return undefined;
  }
  // The sheet's place with no offset, then how far each way keeps PAN_KEEP pixels of it in view.
  const left = sheet.left - canvas.panX;
  const right = sheet.right - canvas.panX;
  const top = sheet.top - canvas.panY;
  const bottom = sheet.bottom - canvas.panY;
  const keep = Math.min(PAN_KEEP, sheet.width / 2, sheet.height / 2);
  return {
    minX: Math.min(0, room.left + keep - right),
    maxX: Math.max(0, room.right - keep - left),
    minY: Math.min(0, room.top + keep - bottom),
    maxY: Math.max(0, room.bottom - keep - top)
  };
}

/** The offset on the sheet: a translate the zoom would scale, so given in the sheet's own pixels. */
export function applyPan(canvas: CanvasInternals): void {
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  if (surface) {
    const translate =
      canvas.panX === 0 && canvas.panY === 0
        ? ""
        : `${canvas.panX / canvas.zoomValue}px ${canvas.panY / canvas.zoomValue}px`;
    if (surface.style.translate !== translate) {
      // The quick add's card hangs on a + the sheet is moving away.
      closeQuickAdd(canvas, false);
      surface.style.translate = translate;
    }
  }
  // The row along the sheet's top edge follows it across.
  canvas.root
    .querySelector<HTMLElement>(".panel--canvas")
    ?.style.setProperty("--page-pan-x", canvas.panX === 0 ? "0px" : `${canvas.panX}px`);
  // The selection toolbar follows the component it hangs on (a zoom comes here too).
  queueSelectionPlace(canvas);
}

export function onPanMove(canvas: CanvasInternals, event: PointerEvent): void {
  const drag = canvas.panDrag;
  if (!drag || event.pointerId !== drag.pointerId) {
    return;
  }
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.moved) {
    // A press that barely moves is a click (it selects, or clears the selection).
    if (Math.hypot(dx, dy) < PAN_SLOP) {
      return;
    }
    drag.moved = true;
    drag.range = panRange(canvas);
    canvas.root.querySelector<HTMLElement>(".canvas-page")?.setAttribute("data-panning", "");
  }
  const range = drag.range;
  canvas.panX = range ? Math.min(range.maxX, Math.max(range.minX, drag.originX + dx)) : drag.originX + dx;
  canvas.panY = range ? Math.min(range.maxY, Math.max(range.minY, drag.originY + dy)) : drag.originY + dy;
  applyPan(canvas);
}

export function onPanEnd(canvas: CanvasInternals, event: PointerEvent): void {
  if (canvas.panDrag && event.pointerId === canvas.panDrag.pointerId) {
    if (canvas.panDrag.moved) {
      canvas.panEndedAt = event.timeStamp;
    }
    endPan(canvas);
  }
}

export function endPan(canvas: CanvasInternals): void {
  window.removeEventListener("pointermove", canvas.onPanMove);
  window.removeEventListener("pointerup", canvas.onPanEnd);
  window.removeEventListener("pointercancel", canvas.onPanEnd);
  canvas.panDrag = undefined;
  canvas.root.querySelector<HTMLElement>(".canvas-page")?.removeAttribute("data-panning");
}

/**
 * Live resize while a sheet edge is being dragged. The sheet is centered, so pulling one
 * edge outward widens it on both sides — the width moves by twice the pointer's travel.
 * Styles are written directly here and the result committed to the controller only on
 * release, so the preview is not rebuilt on every mousemove.
 */
export function onSheetDrag(canvas: CanvasInternals, event: MouseEvent): void {
  const drag = canvas.sheetDrag;
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  if (!drag || !surface) {
    return;
  }
  // The pointer travels in screen pixels; the sheet's width is in its own, which the zoom scales.
  const travel = (event.clientX - drag.startX) / canvas.zoomValue;
  const raw = drag.edge === "right" ? drag.startW + travel * 2 : drag.startW - travel * 2;
  // No upper bound: wider than the pane is allowed — the page scrolls sideways to reach
  // the overflow — and the width is the author's call. A drag is self-limiting anyway
  // (each one adds at most twice the pointer's travel).
  const next = Math.round(Math.max(280, raw));
  drag.lastW = next;
  surface.style.width = `${next}px`;
  surface.style.maxWidth = "none";
  // Re-centered on every move: the scroller lays an over-wide sheet out from its start,
  // and holding the scroll at center is what makes the drag grow both edges evenly.
  canvas.appliedSheetWidth = next;
  syncSheetRoom(canvas, surface);
  centerSheetScroll(canvas);
  // The bar's readout follows the drag live, before the width is committed on release.
  canvas.dispatchEvent(
    new CustomEvent<{ width: number }>("canvas-sheet-resize", {
      detail: { width: next },
      bubbles: true,
      composed: true
    })
  );
}

export function zoomTo(canvas: CanvasInternals, value: number | "fit" | "fit-width"): void {
  // Every call here is the author's (the bar, the keys, a pinch, the phone drawer): it ends the
  // auto-fit, a Fit included, so a resize does not undo what was asked for.
  if (value === "fit-width") {
    zoomWith(canvas, "fit", true, true);
    return;
  }
  zoomWith(canvas, value, false, true);
}

/** The sheet and the page's room as they are drawn: the one place the canvas measures. */
export function measureLayout(canvas: CanvasInternals): {
  sheetWidth: number;
  sheetHeight: number;
  roomWidth: number;
  roomHeight: number;
} {
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
  if (!surface || !page) {
    return { sheetWidth: 0, sheetHeight: 0, roomWidth: 0, roomHeight: 0 };
  }
  // Measured at its own size: the zoom comes off for the reading and goes back with the caller.
  const zoom = surface.style.zoom;
  surface.style.zoom = "";
  const sheet = surface.getBoundingClientRect();
  surface.style.zoom = zoom;
  const style = getComputedStyle(page);
  const room = (size: number, start: string, end: string): number =>
    size - (parseFloat(start) || 0) - (parseFloat(end) || 0);
  return {
    sheetWidth: sheet.width,
    sheetHeight: sheet.height,
    roomWidth: room(page.clientWidth, style.paddingLeft, style.paddingRight),
    roomHeight: room(page.clientHeight, style.paddingTop, style.paddingBottom)
  };
}

export function fitIfOverflowing(canvas: CanvasInternals): void {
  if (canvas.zoomChosen || canvas.shownSurface()) {
    return;
  }
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  if (!surface?.hasAttribute("data-sheet-fixed")) {
    return;
  }
  const target = fitFactor(canvas, true);
  // Unchanged is left alone: a padding change (a selection) or Try it opening must not
  // scroll the page back to the top.
  if (target !== undefined && target !== canvas.zoomValue) {
    zoomWith(canvas, "fit", true, false);
  }
}

/** The zoom that fits the sheet (its width, or the whole page) in the room, as {@link zoomWith} settles it; undefined unmeasured. */
function fitFactor(canvas: CanvasInternals, widthOnly: boolean): number | undefined {
  const { sheetWidth, sheetHeight, roomWidth, roomHeight } = canvas.measureFit();
  if (!(sheetWidth > 0 && roomWidth > 0 && (widthOnly || (sheetHeight > 0 && roomHeight > 0)))) {
    return undefined;
  }
  const raw = widthOnly
    ? Math.min(1, roomWidth / sheetWidth)
    : Math.min(1, roomWidth / sheetWidth, roomHeight / sheetHeight);
  return settleZoom(canvas, raw);
}

/** Steps land on 100% again (1.25 times 0.8 is a hair off 1 in floating point), held between the ends. */
function settleZoom(canvas: CanvasInternals, next: number): number {
  return Math.abs(next - 1) < 0.01 ? 1 : Math.min(zoomMax(canvas), Math.max(CANVAS_ZOOM_MIN, next));
}

/** A surface that zooms itself has its own largest factor; the sheet's stops at double. */
function zoomMax(canvas: CanvasInternals): number {
  return canvas.shownSurface()?.zoom ? SURFACE_ZOOM_MAX : CANVAS_ZOOM_MAX;
}

/** Observes the page so a resize fits a fixed sheet again; jsdom has no ResizeObserver. */
export function observeFit(canvas: CanvasInternals): void {
  if (typeof ResizeObserver === "undefined") {
    return;
  }
  const page = canvas.root.querySelector(".canvas-page") ?? undefined;
  if (page === canvas.fitObserved) {
    return;
  }
  canvas.fitObserver ??= new ResizeObserver(() => canvas.fitIfOverflowing());
  canvas.fitObserver.disconnect();
  canvas.fitObserved = page;
  if (page) {
    // The border box, as the journey map's observer does: the scrollbar's width must not move the reading.
    canvas.fitObserver.observe(page, { box: "border-box" });
    // The notice's slot spans the page's room, so a drawer opening (which moves only the page's padding) fits again too.
    const room = page.querySelector("[data-drop-error]");
    if (room) {
      canvas.fitObserver.observe(room);
    }
  }
}

function zoomWith(canvas: CanvasInternals, value: number | "fit", widthOnly: boolean, chosen: boolean): void {
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
  if (chosen) {
    canvas.zoomChosen = true;
  }
  let next = value === "fit" ? 1 : value;
  // A whole-page Fit shows the form where it belongs: centred, from the top. A width fit
  // (the auto-fit, the drawer's) leaves the page where the author scrolled it.
  if (value === "fit" && !widthOnly) {
    canvas.panX = 0;
    canvas.panY = 0;
  }
  if (value === "fit" && surface && page && !canvas.shownSurface()?.zoom) {
    next = fitFactor(canvas, widthOnly) ?? 1;
  }
  next = settleZoom(canvas, next);
  const changed = next !== canvas.zoomValue;
  canvas.zoomValue = next;
  applyZoom(canvas);
  // A surface that zooms itself (the PDF's pages) is told; the readout above stays the canvas's.
  canvas.shownSurface()?.zoom?.(value === "fit" ? "fit" : next);
  if (value === "fit" && !widthOnly && page) {
    page.scrollTop = 0;
  }
  centerSheetScroll(canvas);
  if (changed) {
    let said: "canvas.zoomMax" | "canvas.zoomMin" | "canvas.zoomSaid";
    if (next >= zoomMax(canvas)) {
      said = "canvas.zoomMax";
    } else if (next <= CANVAS_ZOOM_MIN) {
      said = "canvas.zoomMin";
    } else {
      said = "canvas.zoomSaid";
    }
    canvas.announce(canvas.words.text(said, { percent: Math.round(next * 100) }));
  }
}

/**
 * The sheet's width as drawn, on the page for the room it keeps beside an open drawer
 * (CANVAS_PANEL_STYLES): the applied width or the default, a fixed sheet's padding and border
 * around it, times the zoom. Nothing is measured.
 */
export function syncSheetRoom(canvas: CanvasInternals, surface: HTMLElement): void {
  const width = canvas.appliedSheetWidth ? `${canvas.appliedSheetWidth}px` : "var(--db-sheet-w, 860px)";
  const frame = surface.hasAttribute("data-sheet-fixed") ? " + 2 * var(--db-space-6) + 2 * var(--db-border-w)" : "";
  const sheet = `calc((${width}${frame}) * ${canvas.zoomValue})`;
  surface.parentElement?.style.setProperty("--page-sheet", sheet);
  // The row along the sheet's top edge is as wide as the sheet: it sits beside the page, not in it.
  canvas.root.querySelector<HTMLElement>(".panel--canvas")?.style.setProperty("--page-sheet", sheet);
}

/** The zoom on the sheet and the bar: the level's readout, and the ends' buttons off. */
export function applyZoom(canvas: CanvasInternals): void {
  const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
  if (surface) {
    surface.style.zoom = canvas.zoomValue === 1 ? "" : String(canvas.zoomValue);
    syncSheetRoom(canvas, surface);
  }
  applyPan(canvas);
  // A mode's own surface in the sheet's place may have nothing here to zoom (the journey map has its own).
  const group = canvas.root.querySelector<HTMLElement>("[data-canvas-zoom]");
  if (group) {
    const shown = canvas.shownSurface();
    group.hidden = shown !== undefined && !shown.zoomable;
  }
  // The narrow row's folded tools button has nothing to open when neither the widths nor a worded action of the mode shows; named for what it holds.
  const more = canvas.root.querySelector<HTMLElement>("[data-canvas-more]");
  const devicesGroup = canvas.root.querySelector<HTMLElement>("[data-canvas-devices]");
  const folded = canvas.modeActionsValue.filter((control) => !control.hidden);
  if (more && devicesGroup) {
    more.hidden = devicesGroup.hidden && folded.length === 0;
    const label =
      canvas.modeActionsLabel !== undefined && folded.length > 0
        ? canvas.words.text("shell.doc.moreTools", { mode: canvas.modeActionsLabel })
        : canvas.words.text("canvas.previewWidth");
    more.setAttribute("aria-label", label);
    more.setAttribute("data-tip", label);
  }
  syncCanvasBarShown(canvas);
  const percent = `${Math.round(canvas.zoomValue * 100)}%`;
  const level = canvas.root.querySelector<HTMLElement>("[data-canvas-zoom-level]");
  if (level) {
    writeText(level, percent);
    level.setAttribute("aria-label", canvas.words.text("canvas.zoomBack", { percent }));
  }
  const out = canvas.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="out"]');
  const into = canvas.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="in"]');
  if (out) {
    out.disabled = canvas.zoomValue <= CANVAS_ZOOM_MIN;
  }
  if (into) {
    into.disabled = canvas.zoomValue >= zoomMax(canvas);
  }
}

/** Scrolls the page so the sheet sits centered — an over-wide one shows both overflows evenly. */
export function centerSheetScroll(canvas: CanvasInternals): void {
  const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
  if (page) {
    page.scrollLeft = Math.max(0, (page.scrollWidth - page.clientWidth) / 2);
  }
}

export function onSheetDragEnd(canvas: CanvasInternals): void {
  const drag = canvas.sheetDrag;
  canvas.sheetDrag = undefined;
  window.removeEventListener("mousemove", canvas.onSheetDrag);
  window.removeEventListener("mouseup", canvas.onSheetDragEnd);
  // Committed only if the pointer actually moved: a stray mousedown on the grip must not
  // freeze the sheet at whatever width it happened to have. The width goes to the controller
  // whose tree the sheet draws: the tried form's while it is tried over a mode's tree.
  if (drag?.lastW !== undefined) {
    canvas.sheetController()?.setPreviewWidth(drag.lastW);
  }
}

/** The sheet's gestures: the hand that moves it, a phone's pinch, the grips that set its width. */
export function bindGestures(canvas: CanvasInternals): void {
  // Moving the sheet (the hand): a drag that starts on empty canvas, or any middle-button
  // drag. On the sheet, only where nothing is: a component's press is its own (select, drag
  // to move), a grip's is a resize, a mode's surface draws, and in Try it the form is the
  // person's. Window-level listeners for the drag's duration, as the grips do.
  canvas.root.addEventListener("pointerdown", (event) => {
    const pointer = event as PointerEvent;
    const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
    const path = pointer.composedPath() as Partial<HTMLElement>[];
    if (!page || !path.includes(page) || page.hasAttribute("data-surface") || canvas.panDrag) {
      return;
    }
    // On a phone a finger scrolls the page: the hand is the mouse's alone.
    if (canvas.hasAttribute("data-phone") && pointer.pointerType !== "mouse") {
      return;
    }
    if (pointer.button === 0) {
      const busy = path.some(
        (el) =>
          el.classList?.contains("db-node") ||
          el.dataset?.dbRegionOwner !== undefined ||
          el.dataset?.sheetGrip !== undefined ||
          el.dataset?.canvasSurface !== undefined ||
          el.dataset?.dropError !== undefined ||
          (canvas.previewingValue && el.classList?.contains("canvas-surface"))
      );
      if (busy) {
        return;
      }
    } else if (pointer.button === 1) {
      // The browser's own middle-button scrolling would fight the pan.
      pointer.preventDefault();
    } else {
      return;
    }
    canvas.panDrag = {
      pointerId: pointer.pointerId,
      startX: pointer.clientX,
      startY: pointer.clientY,
      originX: canvas.panX,
      originY: canvas.panY,
      moved: false,
      range: undefined
    };
    window.addEventListener("pointermove", canvas.onPanMove);
    window.addEventListener("pointerup", canvas.onPanEnd);
    window.addEventListener("pointercancel", canvas.onPanEnd);
  });

  // A phone's pinch: two fingers zoom a page that fixes its own width (a PDF
  // layout's); the form's own canvas is the phone's width and scrolls, so it has none.
  let pinch: { distance: number; zoom: number } | undefined;
  const spread = (touches: TouchList): number =>
    Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
  canvas.root.addEventListener(
    "touchstart",
    (event) => {
      const touch = event as TouchEvent;
      if (
        touch.touches.length === 2 &&
        canvas.hasAttribute("data-phone") &&
        canvas.sheetController()?.sheetWidth() !== undefined
      ) {
        pinch = { distance: spread(touch.touches), zoom: canvas.zoomValue };
      }
    },
    { passive: true }
  );
  canvas.root.addEventListener(
    "touchmove",
    (event) => {
      const touch = event as TouchEvent;
      if (!pinch || touch.touches.length !== 2) {
        return;
      }
      touch.preventDefault();
      const distance = spread(touch.touches);
      if (pinch.distance > 0) {
        canvas.zoomTo(pinch.zoom * (distance / pinch.distance));
      }
    },
    { passive: false }
  );
  const endPinch = (event: Event): void => {
    if ((event as TouchEvent).touches.length < 2) {
      pinch = undefined;
    }
  };
  canvas.root.addEventListener("touchend", endPinch);
  canvas.root.addEventListener("touchcancel", endPinch);

  // Custom preview width: drag either edge of the sheet. Window-level move/up listeners
  // are attached only for the drag's duration.
  canvas.root.addEventListener("mousedown", (event) => {
    const grip = (event.target as Partial<HTMLElement> | null)?.dataset?.sheetGrip;
    if (grip !== "left" && grip !== "right") {
      return;
    }
    const surface = canvas.root.querySelector<HTMLElement>(".canvas-surface");
    // The grips are hidden while the tree fixes the width; a stray hit on one must not
    // start a drag the sheet would not honour. The tree is the sheet's: the tried form's over a mode's.
    if (!surface || canvas.sheetController()?.sheetWidth() !== undefined) {
      return;
    }
    canvas.sheetDrag = {
      edge: grip,
      startX: (event as MouseEvent).clientX,
      startW: surface.getBoundingClientRect().width / canvas.zoomValue
    };
    event.preventDefault();
    window.addEventListener("mousemove", canvas.onSheetDrag);
    window.addEventListener("mouseup", canvas.onSheetDragEnd);
  });
}
