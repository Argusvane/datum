/**
 * The canvas's view of the sheet: its zoom (the bar's steps, Fit and the auto-fit of a fixed
 * sheet wider than the page), the hand that moves it, a phone's pinch and the grips that set its
 * width, with the bar's zoom readout. The canvas keeps its public zoom and pan seams and holds one
 * of these; the state tests and the canvas's drawing read (the zoom, the offset) stays on the
 * canvas, reached through a {@link CanvasPanZoomHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords } from "../../logic/builder-texts.js";
import { writeText } from "./canvas-shared.js";
import type { DatumBuilderCanvasElement } from "./canvas-element.js";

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

interface PanRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** What the pan and the zoom read and write of the canvas; see {@link CanvasPanZoom}. */
export interface CanvasPanZoomHost {
  /** The canvas itself: the element the grips' events go out on, and its `measureFit` seam. */
  readonly canvas: DatumBuilderCanvasElement;
  readonly root: ShadowRoot;
  readonly words: BuilderWords;
  zoomValue: number;
  panX: number;
  panY: number;
  zoomChosen: boolean;
  appliedSheetWidth: number | undefined;
  panEndedAt: number;
  readonly modeActionsValue: readonly HTMLElement[];
  readonly modeActionsLabel: string | undefined;
  readonly previewingValue: boolean;
  shownSurface(): { zoom?: ((to: number | "fit") => void) | undefined; zoomable: boolean; tryable: boolean; selectionBar: boolean } | undefined;
  sheetController(): BuilderController | undefined;
  syncCanvasBarShown(): void;
  announce(text: string): void;
}

/** The sheet's zoom and pan on one canvas; see the module's comment. */
export class CanvasPanZoom {
  public constructor(private readonly host: CanvasPanZoomHost) {}

  public fitObserver: ResizeObserver | undefined;
  public fitObserved: Element | undefined;
  public sheetDrag: { edge: "left" | "right"; startX: number; startW: number; lastW?: number } | undefined;
  private panDrag: { pointerId: number; startX: number; startY: number; originX: number; originY: number; moved: boolean; range: PanRange | undefined } | undefined;

  public panTo(x: number, y: number): void {
    const range = this.panRange();
    this.host.panX = range ? Math.min(range.maxX, Math.max(range.minX, x)) : x;
    this.host.panY = range ? Math.min(range.maxY, Math.max(range.minY, y)) : y;
    this.applyPan();
  }

  /**
   * How far the sheet may move: always some of it left in the page, so it can never be lost
   * off an edge. `undefined` where nothing is measured (no layout yet), when any offset goes.
   */
  private panRange(): PanRange | undefined {
    const surface = this.host.root?.querySelector<HTMLElement>(".canvas-surface");
    const page = this.host.root?.querySelector<HTMLElement>(".canvas-page");
    if (!surface || !page) {
      return undefined;
    }
    const sheet = surface.getBoundingClientRect();
    const room = page.getBoundingClientRect();
    if (sheet.width === 0 || room.width === 0) {
      return undefined;
    }
    // The sheet's place with no offset, then how far each way keeps PAN_KEEP pixels of it in view.
    const left = sheet.left - this.host.panX;
    const right = sheet.right - this.host.panX;
    const top = sheet.top - this.host.panY;
    const bottom = sheet.bottom - this.host.panY;
    const keep = Math.min(PAN_KEEP, sheet.width / 2, sheet.height / 2);
    return {
      minX: Math.min(0, room.left + keep - right),
      maxX: Math.max(0, room.right - keep - left),
      minY: Math.min(0, room.top + keep - bottom),
      maxY: Math.max(0, room.bottom - keep - top)
    };
  }

  /** The offset on the sheet: a translate the zoom would scale, so given in the sheet's own pixels. */
  public applyPan(): void {
    const surface = this.host.root?.querySelector<HTMLElement>(".canvas-surface");
    if (surface) {
      surface.style.translate = this.host.panX === 0 && this.host.panY === 0 ? "" : `${this.host.panX / this.host.zoomValue}px ${this.host.panY / this.host.zoomValue}px`;
    }
  }

  private readonly onPanMove = (event: PointerEvent): void => {
    const drag = this.panDrag;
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
      drag.range = this.panRange();
      this.host.root.querySelector<HTMLElement>(".canvas-page")?.setAttribute("data-panning", "");
    }
    const range = drag.range;
    this.host.panX = range ? Math.min(range.maxX, Math.max(range.minX, drag.originX + dx)) : drag.originX + dx;
    this.host.panY = range ? Math.min(range.maxY, Math.max(range.minY, drag.originY + dy)) : drag.originY + dy;
    this.applyPan();
  };

  private readonly onPanEnd = (event: PointerEvent): void => {
    if (this.panDrag && event.pointerId === this.panDrag.pointerId) {
      if (this.panDrag.moved) {
        this.host.panEndedAt = event.timeStamp;
      }
      this.endPan();
    }
  };

  public endPan(): void {
    window.removeEventListener("pointermove", this.onPanMove);
    window.removeEventListener("pointerup", this.onPanEnd);
    window.removeEventListener("pointercancel", this.onPanEnd);
    this.panDrag = undefined;
    this.host.root?.querySelector<HTMLElement>(".canvas-page")?.removeAttribute("data-panning");
  }

  /**
   * Live resize while a sheet edge is being dragged. The sheet is centered, so pulling one
   * edge outward widens it on both sides — the width moves by twice the pointer's travel.
   * Styles are written directly here and the result committed to the controller only on
   * release, so the preview is not rebuilt on every mousemove.
   */
  public readonly onSheetDrag = (event: MouseEvent): void => {
    const drag = this.sheetDrag;
    const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
    if (!drag || !surface) {
      return;
    }
    // The pointer travels in screen pixels; the sheet's width is in its own, which the zoom scales.
    const travel = (event.clientX - drag.startX) / this.host.zoomValue;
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
    this.host.appliedSheetWidth = next;
    this.syncSheetRoom(surface);
    this.centerSheetScroll();
    // The bar's readout follows the drag live, before the width is committed on release.
    this.host.canvas.dispatchEvent(
      new CustomEvent<{ width: number }>("canvas-sheet-resize", { detail: { width: next }, bubbles: true, composed: true })
    );
  };

  public zoomTo(value: number | "fit" | "fit-width"): void {
    // Every call here is the author's (the bar, the keys, a pinch, the phone drawer): it ends the
    // auto-fit, a Fit included, so a resize does not undo what was asked for.
    if (value === "fit-width") {
      this.zoomWith("fit", true, true);
      return;
    }
    this.zoomWith(value, false, true);
  }

  /** The sheet and the page's room as they are drawn: the one place the canvas measures. */
  public measureLayout(): { sheetWidth: number; sheetHeight: number; roomWidth: number; roomHeight: number } {
    const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
    const page = this.host.root.querySelector<HTMLElement>(".canvas-page");
    if (!surface || !page) {
      return { sheetWidth: 0, sheetHeight: 0, roomWidth: 0, roomHeight: 0 };
    }
    // Measured at its own size: the zoom comes off for the reading and goes back with the caller.
    const zoom = surface.style.zoom;
    surface.style.zoom = "";
    const sheet = surface.getBoundingClientRect();
    surface.style.zoom = zoom;
    const style = getComputedStyle(page);
    const room = (size: number, start: string, end: string): number => size - (parseFloat(start) || 0) - (parseFloat(end) || 0);
    return {
      sheetWidth: sheet.width,
      sheetHeight: sheet.height,
      roomWidth: room(page.clientWidth, style.paddingLeft, style.paddingRight),
      roomHeight: room(page.clientHeight, style.paddingTop, style.paddingBottom)
    };
  }

  public fitIfOverflowing(): void {
    if (this.host.zoomChosen || this.host.shownSurface()) {
      return;
    }
    const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
    if (!surface?.hasAttribute("data-sheet-fixed")) {
      return;
    }
    const target = this.fitFactor(true);
    // Unchanged is left alone: a padding change (a selection) or Try it opening must not
    // scroll the page back to the top.
    if (target !== undefined && target !== this.host.zoomValue) {
      this.zoomWith("fit", true, false);
    }
  }

  /** The zoom that fits the sheet (its width, or the whole page) in the room, as {@link zoomWith} settles it; undefined unmeasured. */
  private fitFactor(widthOnly: boolean): number | undefined {
    const { sheetWidth, sheetHeight, roomWidth, roomHeight } = this.host.canvas.measureFit();
    if (!(sheetWidth > 0 && roomWidth > 0 && (widthOnly || (sheetHeight > 0 && roomHeight > 0)))) {
      return undefined;
    }
    const raw = widthOnly ? Math.min(1, roomWidth / sheetWidth) : Math.min(1, roomWidth / sheetWidth, roomHeight / sheetHeight);
    return this.settleZoom(raw);
  }

  /** Steps land on 100% again (1.25 times 0.8 is a hair off 1 in floating point), held between the ends. */
  private settleZoom(next: number): number {
    return Math.abs(next - 1) < 0.01 ? 1 : Math.min(this.zoomMax(), Math.max(CANVAS_ZOOM_MIN, next));
  }

  /** A surface that zooms itself has its own largest factor; the sheet's stops at double. */
  private zoomMax(): number {
    return this.host.shownSurface()?.zoom ? SURFACE_ZOOM_MAX : CANVAS_ZOOM_MAX;
  }

  /** Observes the page so a resize fits a fixed sheet again; jsdom has no ResizeObserver. */
  public observeFit(): void {
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const page = this.host.root.querySelector(".canvas-page") ?? undefined;
    if (page === this.fitObserved) {
      return;
    }
    this.fitObserver ??= new ResizeObserver(() => this.host.canvas.fitIfOverflowing());
    this.fitObserver.disconnect();
    this.fitObserved = page;
    if (page) {
      // The border box, as the journey map's observer does: the scrollbar's width must not move the reading.
      this.fitObserver.observe(page, { box: "border-box" });
      // The notice's slot spans the page's room, so a drawer opening (which moves only the page's padding) fits again too.
      const room = page.querySelector("[data-drop-error]");
      if (room) {
        this.fitObserver.observe(room);
      }
    }
  }

  private zoomWith(value: number | "fit", widthOnly: boolean, chosen: boolean): void {
    const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
    const page = this.host.root.querySelector<HTMLElement>(".canvas-page");
    if (chosen) {
      this.host.zoomChosen = true;
    }
    let next = value === "fit" ? 1 : value;
    // A whole-page Fit shows the form where it belongs: centred, from the top. A width fit
    // (the auto-fit, the drawer's) leaves the page where the author scrolled it.
    if (value === "fit" && !widthOnly) {
      this.host.panX = 0;
      this.host.panY = 0;
    }
    if (value === "fit" && surface && page && !this.host.shownSurface()?.zoom) {
      next = this.fitFactor(widthOnly) ?? 1;
    }
    next = this.settleZoom(next);
    const changed = next !== this.host.zoomValue;
    this.host.zoomValue = next;
    this.applyZoom();
    // A surface that zooms itself (the PDF's pages) is told; the readout above stays the canvas's.
    this.host.shownSurface()?.zoom?.(value === "fit" ? "fit" : next);
    if (value === "fit" && !widthOnly && page) {
      page.scrollTop = 0;
    }
    this.centerSheetScroll();
    if (changed) {
      const said = next >= this.zoomMax() ? "canvas.zoomMax" : next <= CANVAS_ZOOM_MIN ? "canvas.zoomMin" : "canvas.zoomSaid";
      this.host.announce(this.host.words.text(said, { percent: Math.round(next * 100) }));
    }
  }

  /**
   * The sheet's width as drawn, on the page for the room it keeps beside an open drawer
   * (CANVAS_PANEL_STYLES): the applied width or the default, a fixed sheet's padding and border
   * around it, times the zoom. Nothing is measured.
   */
  public syncSheetRoom(surface: HTMLElement): void {
    const width = this.host.appliedSheetWidth ? `${this.host.appliedSheetWidth}px` : "var(--db-sheet-w, 860px)";
    const frame = surface.hasAttribute("data-sheet-fixed") ? " + 2 * var(--db-space-6) + 2 * var(--db-border-w)" : "";
    surface.parentElement?.style.setProperty("--page-sheet", `calc((${width}${frame}) * ${this.host.zoomValue})`);
  }

  /** The zoom on the sheet and the bar: the level's readout, and the ends' buttons off. */
  public applyZoom(): void {
    const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
    if (surface) {
      surface.style.zoom = this.host.zoomValue === 1 ? "" : String(this.host.zoomValue);
      this.syncSheetRoom(surface);
    }
    this.applyPan();
    // A mode's own surface in the sheet's place may have nothing here to zoom (the journey map has its own).
    const group = this.host.root.querySelector<HTMLElement>("[data-canvas-zoom]");
    if (group) {
      const shown = this.host.shownSurface();
      group.hidden = shown !== undefined && !shown.zoomable;
    }
    // The narrow bar's folded tools button has nothing to open when no group and no worded action of the mode shows; named for what it holds.
    const more = this.host.root.querySelector<HTMLElement>("[data-canvas-more]");
    const devicesGroup = this.host.root.querySelector<HTMLElement>("[data-canvas-devices]");
    const folded = this.host.modeActionsValue.filter((control) => !control.hasAttribute("data-builder-primary") && !control.hidden);
    if (more && group && devicesGroup) {
      more.hidden = group.hidden && devicesGroup.hidden && folded.length === 0;
      const label =
        this.host.modeActionsLabel !== undefined && folded.length > 0 ? this.host.words.text("shell.doc.moreTools", { mode: this.host.modeActionsLabel }) : this.host.words.text("canvas.widthZoom");
      more.setAttribute("aria-label", label);
      more.setAttribute("data-tip", label);
    }
    this.host.syncCanvasBarShown();
    const percent = `${Math.round(this.host.zoomValue * 100)}%`;
    const level = this.host.root.querySelector<HTMLElement>("[data-canvas-zoom-level]");
    if (level) {
      writeText(level, percent);
      level.setAttribute("aria-label", this.host.words.text("canvas.zoomBack", { percent }));
    }
    const out = this.host.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="out"]');
    const into = this.host.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="in"]');
    if (out) {
      out.disabled = this.host.zoomValue <= CANVAS_ZOOM_MIN;
    }
    if (into) {
      into.disabled = this.host.zoomValue >= this.zoomMax();
    }
  }

  /** Scrolls the page so the sheet sits centered — an over-wide one shows both overflows evenly. */
  public centerSheetScroll(): void {
    const page = this.host.root.querySelector<HTMLElement>(".canvas-page");
    if (page) {
      page.scrollLeft = Math.max(0, (page.scrollWidth - page.clientWidth) / 2);
    }
  }

  public readonly onSheetDragEnd = (): void => {
    const drag = this.sheetDrag;
    this.sheetDrag = undefined;
    window.removeEventListener("mousemove", this.onSheetDrag);
    window.removeEventListener("mouseup", this.onSheetDragEnd);
    // Committed only if the pointer actually moved: a stray mousedown on the grip must not
    // freeze the sheet at whatever width it happened to have. The width goes to the controller
    // whose tree the sheet draws: the tried form's while it is tried over a mode's tree.
    if (drag?.lastW !== undefined) {
      this.host.sheetController()?.setPreviewWidth(drag.lastW);
    }
  };

  /** The sheet's gestures: the hand that moves it, a phone's pinch, the grips that set its width. */
  public bindGestures(): void {
    // Moving the sheet (the hand): a drag that starts on empty canvas, or any middle-button
    // drag. On the sheet, only where nothing is: a component's press is its own (select, drag
    // to move), a grip's is a resize, a mode's surface draws, and in Try it the form is the
    // person's. Window-level listeners for the drag's duration, as the grips do.
    this.host.root.addEventListener("pointerdown", (event) => {
      const pointer = event as PointerEvent;
      const page = this.host.root.querySelector<HTMLElement>(".canvas-page");
      const path = pointer.composedPath() as HTMLElement[];
      if (!page || !path.includes(page) || page.hasAttribute("data-surface") || this.panDrag) {
        return;
      }
      // On a phone a finger scrolls the page: the hand is the mouse's alone.
      if (this.host.canvas.hasAttribute("data-phone") && pointer.pointerType !== "mouse") {
        return;
      }
      if (pointer.button === 0) {
        const busy = path.some(
          (el) =>
            el?.classList?.contains?.("db-node") ||
            el?.dataset?.dbRegionOwner !== undefined ||
            el?.dataset?.sheetGrip !== undefined ||
            el?.dataset?.canvasSurface !== undefined ||
            el?.dataset?.dropError !== undefined ||
            (this.host.previewingValue && el?.classList?.contains?.("canvas-surface"))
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
      this.panDrag = { pointerId: pointer.pointerId, startX: pointer.clientX, startY: pointer.clientY, originX: this.host.panX, originY: this.host.panY, moved: false, range: undefined };
      window.addEventListener("pointermove", this.onPanMove);
      window.addEventListener("pointerup", this.onPanEnd);
      window.addEventListener("pointercancel", this.onPanEnd);
    });

    // A phone's pinch: two fingers zoom a page that fixes its own width (a PDF
    // layout's); the form's own canvas is the phone's width and scrolls, so it has none.
    let pinch: { distance: number; zoom: number } | undefined;
    const spread = (touches: TouchList): number => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
    this.host.root.addEventListener(
      "touchstart",
      (event) => {
        const touch = event as TouchEvent;
        if (touch.touches.length === 2 && this.host.canvas.hasAttribute("data-phone") && this.host.sheetController()?.sheetWidth() !== undefined) {
          pinch = { distance: spread(touch.touches), zoom: this.host.zoomValue };
        }
      },
      { passive: true }
    );
    this.host.root.addEventListener(
      "touchmove",
      (event) => {
        const touch = event as TouchEvent;
        if (!pinch || touch.touches.length !== 2) {
          return;
        }
        touch.preventDefault();
        const distance = spread(touch.touches);
        if (pinch.distance > 0) {
          this.host.canvas.zoomTo(pinch.zoom * (distance / pinch.distance));
        }
      },
      { passive: false }
    );
    const endPinch = (event: Event): void => {
      if ((event as TouchEvent).touches.length < 2) {
        pinch = undefined;
      }
    };
    this.host.root.addEventListener("touchend", endPinch);
    this.host.root.addEventListener("touchcancel", endPinch);

    // Custom preview width: drag either edge of the sheet. Window-level move/up listeners
    // are attached only for the drag's duration.
    this.host.root.addEventListener("mousedown", (event) => {
      const grip = (event.target as HTMLElement)?.dataset?.sheetGrip;
      if (grip !== "left" && grip !== "right") {
        return;
      }
      const surface = this.host.root.querySelector<HTMLElement>(".canvas-surface");
      // The grips are hidden while the tree fixes the width; a stray hit on one must not
      // start a drag the sheet would not honour. The tree is the sheet's: the tried form's over a mode's.
      if (!surface || this.host.sheetController()?.sheetWidth() !== undefined) {
        return;
      }
      this.sheetDrag = {
        edge: grip,
        startX: (event as MouseEvent).clientX,
        startW: surface.getBoundingClientRect().width / this.host.zoomValue
      };
      event.preventDefault();
      window.addEventListener("mousemove", this.onSheetDrag);
      window.addEventListener("mouseup", this.onSheetDragEnd);
    });
  }

}
