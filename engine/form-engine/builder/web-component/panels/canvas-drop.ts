/**
 * Drag and drop on the canvas: a palette item or a component's grip dragged over the sheet, the
 * drop zones the preview's slots are marked as, the insertion marker, and the drop that adds or
 * moves. The canvas holds one of these and calls its `bindDragDrop` where it binds its other
 * listeners; what it reads of the canvas is a {@link CanvasDropHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords } from "../../logic/builder-texts.js";
import { writeDragPayload } from "../../drag-drop/html5-drag-drop.js";
import { DatumFormRendererElement } from "../../../render/web-component/form-renderer-element.js";
import { BUILDER_DRAG_MIME_TYPE } from "../../drag-drop/html5-drag-drop.js";
import {
  slotEmptyHintsByComponent,
  dropZoneOnPath,
  markDropZones,
  placeMarker,
  slotPlaces,
  zoneInsertion
} from "../builder-shared.js";
import { isStarterSubmitButton } from "../starter-submit.js";
import { writeText } from "./canvas-shared.js";

/** What drag and drop reads of the canvas; see {@link CanvasDrop}. */
export interface CanvasDropHost {
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly rendererEl: DatumFormRendererElement | undefined;
  readonly previewingValue: boolean;
  readonly words: BuilderWords;
  sheetController(): BuilderController | undefined;
}

/** Drag and drop on one canvas; see the module's comment. */
export class CanvasDrop {
  public constructor(private readonly host: CanvasDropHost) {}

  /** Reused insertion marker; positioned imperatively during a drag (no innerHTML churn). */
  private marker: HTMLElement | undefined;
  public activeZone: HTMLElement | undefined;
  /** Each drawn component's place in its slot, read off the tree while a drag is over a zone. */
  private dragPlaces: Map<string, number> | undefined;
  private dropTarget: { parentId: string; slotId: string; index: number } | undefined;
  /** The node whose drag is in flight; the `.db-dragging` class lands on it a tick after
   * `dragstart` (see below), so this must outlive the handler — and be cleared on `dragend`
   * so a drag the browser aborted cannot mark the node after the fact. */
  private dragSourceNode: HTMLElement | undefined;

  public ensureMarker(): HTMLElement {
    if (!this.marker || !this.marker.isConnected) {
      this.marker = document.createElement("div");
      this.marker.className = "db-marker";
    }
    return this.marker;
  }

  public clearDropIndicator(): void {
    this.marker?.remove();
    this.activeZone?.removeAttribute("data-db-drag-over");
    this.activeZone = undefined;
    this.dragPlaces = undefined;
    this.dropTarget = undefined;
  }

  /**
   * Marks the drop zones on what was just drawn: where the binding drew each slot's
   * components, an empty slot's own zone, the root's. Only while editing: the form previewed or
   * tried is a person's, and takes no drops.
   */
  public markZones(): void {
    const root = this.host.rendererEl?.shadowRoot;
    const controller = this.host.sheetController();
    if (!root || !controller) {
      return;
    }
    const prompt = this.host.root.querySelector<HTMLElement>("[data-canvas-empty-root]");
    if (this.host.previewingValue || this.host.rendererEl?.canvasHooks === undefined) {
      for (const element of root.querySelectorAll<HTMLElement>("[data-db-zone]")) {
        for (const name of ["data-dropzone", "data-parent-id", "data-slot-id", "data-axis", "data-db-zone", "data-db-root"]) {
          element.removeAttribute(name);
        }
      }
      if (prompt) {
        prompt.hidden = true;
      }
      return;
    }
    const view = controller.canvasTreeView();
    markDropZones(root, view);
    // A form with nothing in it draws nothing: the canvas says where the first component goes,
    // in the root's own words for its slot (a journey's, a PDF document's) when it has some.
    // A drop anywhere on the sheet lands in the root's zone. A form holding only the Submit button
    // a new form starts with is as good as empty: the prompt stays until something else is placed.
    if (prompt) {
      const primary = view.slots[0]?.slotId;
      const children = view.slots.flatMap((slot) => slot.children);
      const startingOnly = view.type === "form" && children.length === 1 && isStarterSubmitButton(children[0]!.node);
      const empty = (children.length === 0 || startingOnly) && root.querySelector(`[data-dropzone]:not([data-db-zone])[data-parent-id="${view.id.replace(/["\\]/g, "\\$&")}"]`) === null;
      // A blank hint says nothing (a journey's Check answers or exit step, which asks no field): no prompt.
      const text = empty ? ((primary !== undefined ? slotEmptyHintsByComponent(view).get(view.id)?.get(primary) : undefined) ?? this.host.words.text("canvas.dropRoot")) : "";
      prompt.hidden = !empty || text === "";
      if (empty && text !== "") {
        writeText(prompt, text);
      }
    }
  }

  /**
   * Whether a drag carries a builder payload. `dataTransfer.getData` is empty until `drop`
   * (the browser withholds a drag's data while it is in flight), but `types` is readable — so
   * this is the only way to tell one of our drags from a file or a text selection during
   * `dragover`, and it keeps the canvas from swallowing drags that are not ours.
   */
  private isBuilderDrag(transfer: DataTransfer | null): boolean {
    if (!transfer) {
      return false;
    }
    const types = transfer.types;
    return types ? Array.from(types).includes(BUILDER_DRAG_MIME_TYPE) : false;
  }

  /**
   * The root's own drop zone, used when a drag is over the canvas but no closer zone: the
   * first slot the root declares — a form's `content`, a PDF document's `body` — so a drop on
   * blank paper appends to the document. Taking the root's first zone in document order
   * instead put every such drop on the PDF sheet into the header band, which the page draws
   * first. That first zone remains the answer for a root whose slots the tree does not list.
   */
  private rootDropZone(): HTMLElement | undefined {
    const rootId = this.host.ctrl?.canvasRootId();
    if (!rootId) {
      return undefined;
    }
    const zones = [
      ...(this.host.rendererEl?.shadowRoot?.querySelectorAll<HTMLElement>("[data-dropzone]") ?? [])
    ].filter((zone) => zone.dataset.parentId === rootId);
    const primary = this.host.ctrl?.canvasTreeView().slots[0]?.slotId;
    return zones.find((zone) => zone.dataset.slotId === primary) ?? zones[0];
  }

  /** A drag over the canvas: a palette item or a component's grip, its drop zones and the marker, the drop. */
  public bindDragDrop(): void {
    this.host.root.addEventListener("dragstart", (event) => {
      const dragEvent = event as DragEvent;
      const path = dragEvent.composedPath() as HTMLElement[];
      const handle = path.find((el) => el?.dataset?.dbHandle !== undefined);
      const componentId = handle?.dataset.dbHandle;
      const node = path.find((el) => el?.classList?.contains?.("db-node"));
      if (!dragEvent.dataTransfer || !componentId || !this.host.ctrl) {
        return;
      }
      writeDragPayload(dragEvent.dataTransfer, this.host.ctrl.dragPayloadForComponent(componentId));
      dragEvent.dataTransfer.effectAllowed = "move";
      // Drag the whole field, not the grip that started it.
      if (node && typeof dragEvent.dataTransfer.setDragImage === "function") {
        dragEvent.dataTransfer.setDragImage(node, 12, 12);
      }
      /*
       * Deferred: `.db-dragging` hides the grip (the drag *source*), and Chromium aborts a
       * drag whose source leaves the render tree while `dragstart` is still dispatching —
       * the class must land only after the browser has actually begun the drag.
       */
      this.dragSourceNode = node;
      setTimeout(() => this.dragSourceNode?.classList.add("db-dragging"), 0);
    });

    this.host.root.addEventListener("dragover", (event) => {
      const dragEvent = event as DragEvent;
      const transfer = dragEvent.dataTransfer;
      const path = dragEvent.composedPath() as HTMLElement[];
      if (!this.isBuilderDrag(transfer)) {
        return;
      }

      /*
       * Accept the drag across the whole canvas, not only over a drop zone.
       *
       * A `dragover` that does not `preventDefault()` means "cannot drop here", and the
       * browser answers by swapping the copy badge for the no-entry cursor. The gaps between
       * fields, the form's own padding and the panel's margin are all outside any zone, so a
       * palette drag would lose its "+" the instant it entered the canvas. Falling back to
       * the form's own drop zone keeps the badge for the whole drag and makes a drop onto the
       * canvas background append to the form, which is what the gesture looks like it does.
       *
       * Where it lands is `dropZoneOnPath`'s answer — the nearest zone on the path, else the
       * one zone a container's own chrome wraps (a PDF band's label, a tab panel's padding, a
       * group's legend) — and, over the canvas background, the root's primary slot.
       */
      const overSurface = path.some(
        (el) =>
          el?.classList?.contains?.("canvas-surface") === true ||
          // The page around the sheet counts too: a drop aimed just below the last field
          // lands on the page, and it plainly means "put it at the end of the form".
          el?.classList?.contains?.("canvas-page") === true
      );
      const zone = dropZoneOnPath(path) ?? (overSurface ? this.rootDropZone() : undefined);
      if (!zone) {
        // Over the panel's own chrome. The wrapper keeps the drag alive (and the badge with
        // it); there is just nowhere here to show an insertion point.
        this.clearDropIndicator();
        return;
      }
      dragEvent.preventDefault();
      if (transfer) {
        // Echo back what the source declared: "copy" for a palette template (so the green "+"
        // shows), "move" for a component already on the canvas.
        transfer.dropEffect = transfer.effectAllowed === "copy" ? "copy" : "move";
      }

      // The components drawn in the zone, wherever the binding put them (a list item, a table
      // cell): the pointer's place among them, counted in the slot as the tree has it.
      // Read off the tree once per zone the drag is over, not on every dragover.
      const view = this.dragPlaces === undefined ? this.host.ctrl?.canvasTreeView() : undefined;
      const places = (this.dragPlaces ??= view ? slotPlaces(view) : new Map<string, number>());
      const { index, before, after, axis } = zoneInsertion(zone, { x: dragEvent.clientX, y: dragEvent.clientY }, (id) => places.get(id));

      if (this.activeZone && this.activeZone !== zone) {
        this.activeZone.removeAttribute("data-db-drag-over");
      }
      this.activeZone = zone;
      zone.setAttribute("data-db-drag-over", "");

      placeMarker(this.ensureMarker(), zone, before, after, axis);

      this.dropTarget = {
        parentId: zone.dataset.parentId || "root",
        slotId: zone.dataset.slotId || "content",
        index
      };
    });

    this.host.root.addEventListener("dragleave", (event) => {
      // Only clear when the pointer actually left the panel, not on inner boundaries.
      const related = (event as DragEvent).relatedTarget as Node | null;
      if (!related || !this.host.root.contains(related)) {
        this.clearDropIndicator();
      }
    });

    this.host.root.addEventListener("dragend", () => {
      this.clearDragging();
      this.clearDropIndicator();
    });

    this.host.root.addEventListener("drop", (event) => {
      const dragEvent = event as DragEvent;
      dragEvent.preventDefault();
      const target = this.dropTarget;
      this.clearDragging();
      this.clearDropIndicator();
      if (!dragEvent.dataTransfer || !this.host.ctrl || !target) {
        return;
      }
      this.host.ctrl.applyDrop(dragEvent.dataTransfer, target.parentId, target.slotId, target.index);
    });
  }

  private clearDragging(): void {
    this.dragSourceNode = undefined;
    this.host.rendererEl?.shadowRoot
      ?.querySelector(".db-node.db-dragging")
      ?.classList.remove("db-dragging");
  }

}
