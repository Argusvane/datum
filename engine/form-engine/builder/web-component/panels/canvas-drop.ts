/**
 * Drag and drop on the canvas: a palette item or a component's grip dragged over the sheet, the
 * drop zones the preview's slots are marked as, the insertion marker, and the drop that adds or
 * moves. The canvas calls `bindDragDrop` where it binds its other listeners, handing itself over
 * as a {@link CanvasInternals}; the state they keep (the marker, the zone, the drop) is the canvas's.
 */
import { writeDragPayload } from "../../drag-drop/html5-drag-drop.js";
import { BUILDER_DRAG_MIME_TYPE } from "../../drag-drop/html5-drag-drop.js";
import {
  slotEmptyHintsByComponent,
  dropZoneOnPath,
  markDropZones,
  placeMarker,
  slotPlaces,
  zoneInsertion
} from "../shared/drop-zones.js";
import { isStarterSubmitButton } from "../../starter-submit.js";
import { writeText, type CanvasInternals } from "./canvas-shared.js";
import { attrSelector } from "../shared/selectors.js";

export function ensureMarker(canvas: CanvasInternals): HTMLElement {
  if (!canvas.marker || !canvas.marker.isConnected) {
    canvas.marker = document.createElement("div");
    canvas.marker.className = "db-marker";
  }
  return canvas.marker;
}

export function clearDropIndicator(canvas: CanvasInternals): void {
  canvas.marker?.remove();
  canvas.activeZone?.removeAttribute("data-db-drag-over");
  canvas.activeZone = undefined;
  canvas.dragPlaces = undefined;
  canvas.dropTarget = undefined;
}

/**
 * Marks the drop zones on what was just drawn: where the binding drew each slot's
 * components, an empty slot's own zone, the root's. Only while editing: the form previewed or
 * tried is a person's, and takes no drops.
 */
export function markZones(canvas: CanvasInternals): void {
  const root = canvas.rendererEl?.shadowRoot;
  const controller = canvas.sheetController();
  if (!root || !controller) {
    return;
  }
  const prompt = canvas.root.querySelector<HTMLElement>("[data-canvas-empty-root]");
  if (canvas.previewingValue || canvas.rendererEl.canvasHooks === undefined) {
    for (const element of root.querySelectorAll<HTMLElement>("[data-db-zone]")) {
      for (const name of [
        "data-dropzone",
        "data-parent-id",
        "data-slot-id",
        "data-axis",
        "data-db-zone",
        "data-db-root"
      ]) {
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
    const empty =
      (children.length === 0 || startingOnly) &&
      root.querySelector(`[data-dropzone]:not([data-db-zone])${attrSelector("data-parent-id", view.id)}`) === null;
    // A blank hint says nothing (a journey's Check answers or exit step, which asks no field): no prompt.
    const text = empty
      ? ((primary !== undefined ? slotEmptyHintsByComponent(view).get(view.id)?.get(primary) : undefined) ??
        canvas.words.text("canvas.dropRoot"))
      : "";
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
function isBuilderDrag(transfer: Partial<DataTransfer> | null): boolean {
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
function rootDropZone(canvas: CanvasInternals): HTMLElement | undefined {
  const rootId = canvas.ctrl?.canvasRootId();
  if (!rootId) {
    return undefined;
  }
  const zones = [...(canvas.rendererEl?.shadowRoot?.querySelectorAll<HTMLElement>("[data-dropzone]") ?? [])].filter(
    (zone) => zone.dataset.parentId === rootId
  );
  if (zones.length <= 1) {
    // The usual root, one slot: nothing to choose, and no tree to build on every dragover.
    return zones[0];
  }
  const primary = canvas.ctrl?.canvasTreeView().slots[0]?.slotId;
  return zones.find((zone) => zone.dataset.slotId === primary) ?? zones[0];
}

/** A drag over the canvas: a palette item or a component's grip, its drop zones and the marker, the drop. */
export function bindDragDrop(canvas: CanvasInternals): void {
  canvas.root.addEventListener("dragstart", (event) => {
    const dragEvent = event as DragEvent;
    const path = dragEvent.composedPath() as HTMLElement[];
    const handle = path.find((el) => (el as Partial<HTMLElement>).dataset?.dbHandle !== undefined);
    const componentId = handle?.dataset.dbHandle;
    const node = path.find((el) => (el as Partial<HTMLElement>).classList?.contains("db-node"));
    if (!dragEvent.dataTransfer || !componentId || !canvas.ctrl) {
      return;
    }
    writeDragPayload(dragEvent.dataTransfer, canvas.ctrl.dragPayloadForComponent(componentId));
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
    canvas.dragSourceNode = node;
    setTimeout(() => {
      canvas.dragSourceNode?.classList.add("db-dragging");
      // The selection toolbar goes while a component is dragged: it would hang where it was.
      canvas.root
        .querySelector(".panel--canvas")
        ?.toggleAttribute("data-dragging", canvas.dragSourceNode !== undefined);
    }, 0);
  });

  canvas.root.addEventListener("dragover", (event) => {
    const dragEvent = event as DragEvent;
    const transfer = dragEvent.dataTransfer;
    const path = dragEvent.composedPath() as HTMLElement[];
    if (!isBuilderDrag(transfer)) {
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
        (el as Partial<HTMLElement>).classList?.contains("canvas-surface") === true ||
        // The page around the sheet counts too: a drop aimed just below the last field
        // lands on the page, and it plainly means "put it at the end of the form".
        (el as Partial<HTMLElement>).classList?.contains("canvas-page") === true
    );
    const zone = dropZoneOnPath(path) ?? (overSurface ? rootDropZone(canvas) : undefined);
    if (!zone) {
      // Over the panel's own chrome. The wrapper keeps the drag alive (and the badge with
      // it); there is just nowhere here to show an insertion point.
      clearDropIndicator(canvas);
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
    const view = canvas.dragPlaces === undefined ? canvas.ctrl?.canvasTreeView() : undefined;
    const places = (canvas.dragPlaces ??= view ? slotPlaces(view) : new Map<string, number>());
    const aimed = zoneInsertion(zone, { x: dragEvent.clientX, y: dragEvent.clientY }, (id) => places.get(id));
    const parentId = zone.dataset.parentId || "root";
    const slotId = zone.dataset.slotId || "content";
    // A new component ("copy") may land elsewhere than the pointer says: before the Submit button a
    // new form starts with, when that is all it holds. The marker goes where the drop will.
    const index =
      transfer?.effectAllowed === "copy" && canvas.ctrl
        ? canvas.ctrl.newComponentDropIndex(parentId, slotId, aimed.index)
        : aimed.index;
    // Moved, it is before the slot's one component, which the marker would have followed.
    const before = index === aimed.index ? aimed.before : (aimed.before ?? aimed.after);

    if (canvas.activeZone && canvas.activeZone !== zone) {
      canvas.activeZone.removeAttribute("data-db-drag-over");
    }
    canvas.activeZone = zone;
    zone.setAttribute("data-db-drag-over", "");

    placeMarker(ensureMarker(canvas), zone, before, aimed.after, aimed.axis);

    canvas.dropTarget = { parentId, slotId, index };
  });

  canvas.root.addEventListener("dragleave", (event) => {
    // Only clear when the pointer actually left the panel, not on inner boundaries.
    const related = (event as DragEvent).relatedTarget as Node | null;
    if (!related || !canvas.root.contains(related)) {
      clearDropIndicator(canvas);
    }
  });

  canvas.root.addEventListener("dragend", () => {
    clearDragging(canvas);
    clearDropIndicator(canvas);
  });

  canvas.root.addEventListener("drop", (event) => {
    const dragEvent = event as DragEvent;
    dragEvent.preventDefault();
    const target = canvas.dropTarget;
    clearDragging(canvas);
    clearDropIndicator(canvas);
    if (!dragEvent.dataTransfer || !canvas.ctrl || !target) {
      return;
    }
    canvas.ctrl.applyDrop(dragEvent.dataTransfer, target.parentId, target.slotId, target.index);
  });
}

function clearDragging(canvas: CanvasInternals): void {
  canvas.dragSourceNode = undefined;
  canvas.rendererEl?.shadowRoot?.querySelector(".db-node.db-dragging")?.classList.remove("db-dragging");
  canvas.root.querySelector(".panel--canvas")?.removeAttribute("data-dragging");
}
