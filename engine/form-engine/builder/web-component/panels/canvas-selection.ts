/**
 * What the canvas does with its selection: the selection bar's actions and the Delete prompt
 * they put up, a choice field's "No options yet", Move to... and the keyboard move mode (a lazy
 * chunk), and the arrow keys' walk through the components. The canvas calls these from its
 * listeners, handing itself over as a {@link CanvasInternals}; the state they keep is the canvas's.
 */
import type { CanvasMoveHost } from "../../drag-drop/move-ui.js";
import type { BuilderTextKey } from "../../logic/builder-texts.js";
import { treeViewDescendants, type NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { placeMarker } from "../shared/drop-zones.js";
import { deleteConfirmHtml } from "../shared/markup.js";
import { builderModalUp, showBuilderModal } from "../shared/modal-place.js";
import { isRendered } from "../shared/rendered.js";
import { describeDelete, DATUM_BUILDER_PROPERTIES_TAG } from "./panel-shared.js";
import type { DatumBuilderPropertiesElement } from "./inspector-element.js";
import type { CanvasInternals } from "./canvas-shared.js";
import { clearDropIndicator, ensureMarker } from "./canvas-drop.js";
import { formLoad, hold, holds } from "../../held.js";
import { loadChunk } from "../../retrying-import.js";

/** The canvas's components in reading order (depth first, slot by slot), the root left out: what the arrow keys walk. */
export function readingOrder(view: NestedTreeNodeView): NestedTreeNodeView[] {
  return treeViewDescendants(view);
}

/**
 * The Move to... dialog and the keyboard move mode: a lazy chunk, loaded on the first
 * Move to... or `M`. A rejected load is forgotten, as `loadTryIt`'s is, so the next press asks again.
 */
type MoveUiModule = typeof import("../../drag-drop/move-ui.js");
export type CanvasMoveType = InstanceType<MoveUiModule["CanvasMove"]>;

const moveUiChunk = { fetch: () => import("../../drag-drop/move-ui.js") };

function loadMoveUi(): Promise<MoveUiModule> {
  return loadChunk(moveUiChunk);
}

/** The selection bar's actions, in its order. */
export const SELECTION_ACTIONS: ReadonlyArray<{
  id: "up" | "down" | "move" | "add" | "duplicate" | "logic" | "delete";
  label: BuilderTextKey;
  tip?: BuilderTextKey;
  glyph: string;
}> = [
  { id: "up", label: "common.moveUp", glyph: "M12 19V5M6 11l6-6 6 6" },
  { id: "down", label: "common.moveDown", glyph: "M12 5v14M6 13l6 6 6-6" },
  // Anywhere it may go; the dialog's and the move mode's words are the chunk's.
  {
    id: "move",
    label: "canvas.action.move",
    tip: "canvas.action.moveTip",
    glyph: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"
  },
  // The quick add card, under the component: the keyboard's way to the + on its bottom edge.
  { id: "add", label: "canvas.action.add", tip: "canvas.action.addTip", glyph: "M12 5v14M5 12h14" },
  { id: "duplicate", label: "canvas.action.duplicate", glyph: "M9 9h11v11H9zM5 15H4V4h11v1" },
  { id: "logic", label: "canvas.action.logic", glyph: "M6 3v6a3 3 0 003 3h6a3 3 0 013 3v6M6 21v-2M18 3v2" },
  { id: "delete", label: "common.delete", glyph: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" }
];

/** The Delete action for the selection now: the mode's (see {@link deleteAction}) when it names it. */
function deleteActionFor(
  canvas: CanvasInternals,
  componentId: string | undefined
): { label: string; run(): void } | undefined {
  const action = canvas.deleteActionValue;
  return action && componentId !== undefined && action.componentId === componentId ? action : undefined;
}

/** Words the bar's Delete as the mode's action for the selection, or puts its own words back. */
export function syncDeleteLabel(canvas: CanvasInternals): void {
  const action = deleteActionFor(canvas, canvas.ctrl?.selectedComponentId());
  if (!action && !canvas.deleteRelabelled) {
    return;
  }
  const entry = SELECTION_ACTIONS.find((candidate) => candidate.id === "delete")!;
  for (const button of canvas.root.querySelectorAll<HTMLElement>('[data-selection-action="delete"]')) {
    const label = action ? action.label : canvas.words.text(entry.label);
    button.setAttribute("aria-label", label);
    button.setAttribute("data-tip", action ? action.label : canvas.words.text(entry.tip ?? entry.label));
  }
  canvas.deleteRelabelled = action !== undefined;
}

/** Runs a selection toolbar action on the selection; `from` is the button pressed, where focus goes back to. */
export function runSelectionAction(canvas: CanvasInternals, action: string, from?: HTMLElement): void {
  const controller = canvas.ctrl;
  const selected = controller?.selectedComponentId();
  if (!controller || selected === undefined || selected === controller.canvasRootId()) {
    return;
  }
  switch (action) {
    case "up":
      controller.requestMoveBy(selected, -1);
      return;
    case "down":
      controller.requestMoveBy(selected, 1);
      return;
    case "move":
      // Another place may be another container out of sight (another journey step): asked first.
      canvas.guarded(() => withMover(canvas, (mover) => mover.openDialog(selected)));
      return;
    case "add":
      canvas.openAddAfter(from);
      return;
    case "duplicate":
      controller.requestDuplicate(selected);
      return;
    case "logic":
      if (canvas.canvasFeaturesValue.logic) {
        canvas.dispatchEvent(
          new CustomEvent<{ componentId: string }>("canvas-add-logic", {
            detail: { componentId: selected },
            bubbles: true,
            composed: true
          })
        );
      }
      return;
    case "delete": {
      // A mode's action standing in for Delete (a placement taken off its step) asks nothing more.
      const replaced = deleteActionFor(canvas, selected);
      if (replaced) {
        if (!controller.isFixedNode(selected)) {
          replaced.run();
        }
        return;
      }
      openDeleteConfirm(canvas, selected);
      return;
    }
  }
}

/** Delete asks first, with the inspector's own prompt (it names the subtree that goes with it). */
function openDeleteConfirm(canvas: CanvasInternals, componentId: string): void {
  const controller = canvas.ctrl;
  const host = canvas.root.querySelector<HTMLElement>("[data-canvas-prompt]");
  const pending =
    controller && !controller.isFixedNode(componentId)
      ? describeDelete(controller, componentId, canvas.wordsFor(undefined))
      : undefined;
  if (!host || !controller || !pending) {
    return;
  }
  host.innerHTML = deleteConfirmHtml(pending, canvas.wordsFor(undefined));
  canvas.deleteConfirmFor = { controller, componentId, described: JSON.stringify(pending) };
  const dialog = host.querySelector<HTMLDialogElement>("dialog")!;
  showBuilderModal(dialog);
  dialog.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
}

/**
 * Takes the Delete prompt down when the form under it no longer is the one it asked about:
 * another controller on the canvas, a form loaded from scratch (`stale`), or the component it
 * names gone or described differently (renamed, its subtree or what names it changed). The
 * prompt's Delete would otherwise remove whatever has that id now.
 */
export function syncDeleteConfirm(canvas: CanvasInternals, stale = false): void {
  const shown = canvas.deleteConfirmFor;
  if (!shown) {
    return;
  }
  const controller = canvas.ctrl;
  if (!stale && controller === shown.controller) {
    const id = shown.componentId;
    const now = controller.isFixedNode(id) ? undefined : describeDelete(controller, id, canvas.wordsFor(undefined));
    if (now && JSON.stringify(now) === shown.described) {
      return;
    }
  }
  closeDeleteConfirm(canvas);
}

export function closeDeleteConfirm(canvas: CanvasInternals): void {
  canvas.deleteConfirmFor = undefined;
  const host = canvas.root.querySelector<HTMLElement>("[data-canvas-prompt]");
  const dialog = host?.querySelector<HTMLDialogElement>("dialog");
  if (!host || !dialog) {
    return;
  }
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  }
  host.innerHTML = "";
  canvas.root.querySelector<HTMLElement>(".canvas-page")?.focus();
}

/**
 * A choice field's "No options yet": the field is selected through the unsaved-edits
 * guard, the inspector opened as Enter opens it, and its options editor put up. A selection
 * the guard holds (its prompt is up) goes no further.
 */
export function editOptionsOf(canvas: CanvasInternals, componentId: string): void {
  const controller = canvas.ctrl;
  canvas.pendingEditOptions = undefined;
  if (!controller?.requestSelect(componentId)) {
    // Held by the unsaved prompt: once Apply or Discard lets the selection land on this
    // component, the options editor follows, so the author clicks the hint once.
    canvas.pendingEditOptions = componentId;
    return;
  }
  openOptionsEditorOn(canvas, componentId);
}

export function openOptionsEditorOn(canvas: CanvasInternals, componentId: string): void {
  canvas.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
  const scope = canvas.getRootNode() as ParentNode;
  // The editor is the inspector's lazy chunk: the first open waits for it, and nothing here needs to know when.
  void (scope.querySelector(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement | null)?.editOptions(
    componentId
  );
}

// --- Move to... and the keyboard move mode ----------------------------------------

/**
 * The mover, once its chunk is in: `run` gets it then. A load that fails is forgotten (the
 * module's memo retries), and the canvas is as it was; nothing is said for a key press.
 */
export function withMover(canvas: CanvasInternals, run: (mover: CanvasMoveType) => void): void {
  if (canvas.mover) {
    run(canvas.mover);
    return;
  }
  // Asked of the canvas as it stood: Try it turned on, the selection moved, another form loaded or
  // the canvas left the screen (another workspace) or a modal came up while the chunk came, and the ask is dropped.
  const ticket = hold(
    formLoad(() => canvas.ctrl),
    () => canvas.ctrl?.selectedComponentId(),
    () => canvas.previewing,
    holds(() => isRendered(canvas) && !builderModalUp())
  );
  void loadMoveUi().then(
    (module) => {
      canvas.mover ??= new module.CanvasMove(moverHost(canvas));
      if (ticket()) {
        run(canvas.mover);
      }
    },
    (error: unknown) => console.warn("datum-builder: the Move to… chunk did not load.", error)
  );
}

/** What the mover borrows from the canvas: its controller, roots, words and the drag's marker. */
function moverHost(canvas: CanvasInternals): CanvasMoveHost {
  return {
    controller: () => canvas.ctrl,
    root: canvas.root,
    previewRoot: () => canvas.rendererEl?.shadowRoot ?? undefined,
    words: () => canvas.words,
    announce: (text) => canvas.announce(text),
    revealComponent: (componentId) => canvas.rendererEl?.revealComponent(componentId),
    showMarker: (zone, before) => {
      if (canvas.activeZone && canvas.activeZone !== zone) {
        canvas.activeZone.removeAttribute("data-db-drag-over");
      }
      canvas.activeZone = zone;
      zone.setAttribute("data-db-drag-over", "");
      const marker = ensureMarker(canvas);
      placeMarker(marker, zone, before, undefined, zone.dataset.axis === "horizontal" ? "horizontal" : "vertical");
      return marker;
    },
    clearMarker: () => clearDropIndicator(canvas),
    focusCanvas: () => canvas.root.querySelector<HTMLElement>(".canvas-page")?.focus(),
    rtl: () => getComputedStyle(canvas).direction === "rtl"
  };
}

/** Arrow keys walk the components in reading order; the selection says where it landed. */
export function stepSelection(
  canvas: CanvasInternals,
  to: "next" | "previous" | "first" | "last" | "in" | "out"
): void {
  const controller = canvas.ctrl;
  if (!controller) {
    return;
  }
  const view = controller.canvasTreeView();
  // A root whose own chrome is drawn (a journey step's heading and buttons) is a stop too, the
  // first: where its heading sits. Every other root is reached from the strip, not the walk.
  const owner = controller.canvasRegionOwner();
  const ownsChrome = owner !== undefined && owner.id === view.id;
  const order = ownsChrome ? [view, ...readingOrder(view)] : readingOrder(view);
  if (order.length === 0) {
    return;
  }
  const at = order.findIndex((entry) => entry.id === controller.selectedComponentId());
  let index: number;
  if (to === "in" || to === "out") {
    const current = order[at];
    if (!current) {
      index = 0;
    } else if (to === "in") {
      const first = current.slots.find((slot) => slot.children.length > 0)?.children[0];
      index = first ? order.findIndex((entry) => entry.id === first.id) : -1;
    } else {
      const parent = controller.parentOf(current.id)?.parentId;
      index = parent === undefined ? -1 : order.findIndex((entry) => entry.id === parent);
    }
    if (index < 0) {
      return;
    }
  } else {
    if (to === "first") {
      index = 0;
    } else if (to === "last") {
      index = order.length - 1;
    } else if (at < 0) {
      index = 0;
    } else {
      index = Math.min(order.length - 1, Math.max(0, at + (to === "next" ? 1 : -1)));
    }
  }
  const target = order[index]!;
  const go = (): void => {
    if (controller.requestSelect(target.id)) {
      const announce = canvas.root.querySelector<HTMLElement>("[data-canvas-announce]");
      if (announce) {
        // The root that owns its chrome is said as its chrome is named.
        const label = ownsChrome && target === view ? owner.label : target.label || target.id;
        announce.textContent = canvas.words.text("canvas.position", {
          label,
          type: target.type,
          n: index + 1,
          total: order.length
        });
      }
    }
  };
  // Through the inspector's guard when it edits on another controller.
  if (target.id === controller.selectedComponentId()) {
    go();
  } else {
    canvas.guarded(go);
  }
}

/**
 * Selects `componentId` from a click: through the controller's own guard, and first through
 * {@link selectionGuard} when the selection moves. The component already selected is
 * selected again at once, as the controller does.
 */
export function selectAway(canvas: CanvasInternals, componentId: string | undefined, before?: () => void): void {
  const controller = canvas.ctrl;
  if (!controller) {
    return;
  }
  if (componentId === controller.selectedComponentId()) {
    before?.();
    controller.requestSelect(componentId);
    return;
  }
  canvas.guarded(() => {
    before?.();
    controller.requestSelect(componentId);
  });
}
