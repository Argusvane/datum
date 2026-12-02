/**
 * What the canvas does with its selection: the selection bar's actions and the Delete prompt
 * they put up, a choice field's "No options yet", Move to... and the keyboard move mode (a lazy
 * chunk), and the arrow keys' walk through the components. The canvas holds one of these and
 * calls it from its listeners; what it reads of the canvas is a {@link CanvasSelectionHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { CanvasMoveHost } from "../../drag-drop/move-ui.js";
import { BuilderWords, type BuilderTextKey, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { DatumFormRendererElement } from "../../../render/web-component/form-renderer-element.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { placeMarker, deleteConfirmHtml } from "../builder-shared.js";
import { showBuilderModal } from "../modal-place.js";
import { describeDelete, DATUM_BUILDER_PROPERTIES_TAG } from "./panel-shared.js";
import type { DatumBuilderPropertiesElement } from "./inspector-element.js";
import type { DatumBuilderCanvasElement } from "./canvas-element.js";
import type { CanvasDrop } from "./canvas-drop.js";

/** The canvas's components in reading order (depth first, slot by slot), the root left out: what the arrow keys walk. */
export function readingOrder(view: NestedTreeNodeView): NestedTreeNodeView[] {
  const out: NestedTreeNodeView[] = [];
  const walk = (node: NestedTreeNodeView): void => {
    for (const slot of node.slots) {
      for (const child of slot.children) {
        out.push(child);
        walk(child);
      }
    }
  };
  walk(view);
  return out;
}

/**
 * The Move to... dialog and the keyboard move mode: a lazy chunk, loaded on the first
 * Move to... or `M`. A rejected load is forgotten, as `loadTryIt`'s is, so the next press asks again.
 */
type MoveUiModule = typeof import("../../drag-drop/move-ui.js");
type CanvasMoveType = InstanceType<MoveUiModule["CanvasMove"]>;

let moveUiLoad: Promise<MoveUiModule> | undefined;

function loadMoveUi(): Promise<MoveUiModule> {
  if (!moveUiLoad) {
    const next = import("../../drag-drop/move-ui.js");
    next.catch(() => {
      if (moveUiLoad === next) {
        moveUiLoad = undefined;
      }
    });
    moveUiLoad = next;
  }
  return moveUiLoad;
}

/** The selection bar's actions, in its order. */
export const SELECTION_ACTIONS: ReadonlyArray<{ id: "up" | "down" | "move" | "duplicate" | "logic" | "delete"; label: BuilderTextKey; tip?: BuilderTextKey; glyph: string }> = [
  { id: "up", label: "common.moveUp", glyph: "M12 19V5M6 11l6-6 6 6" },
  { id: "down", label: "common.moveDown", glyph: "M12 5v14M6 13l6 6 6-6" },
  // Anywhere it may go; the dialog's and the move mode's words are the chunk's.
  { id: "move", label: "canvas.action.move", tip: "canvas.action.moveTip", glyph: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" },
  { id: "duplicate", label: "canvas.action.duplicate", glyph: "M9 9h11v11H9zM5 15H4V4h11v1" },
  { id: "logic", label: "canvas.action.logic", glyph: "M6 3v6a3 3 0 003 3h6a3 3 0 013 3v6M6 21v-2M18 3v2" },
  { id: "delete", label: "common.delete", glyph: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" }
];

/** What the selection's actions read of the canvas; see {@link CanvasSelection}. */
export interface CanvasSelectionHost {
  /** The canvas itself: the element events go out on, whose root node holds the inspector. */
  readonly canvas: DatumBuilderCanvasElement;
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly rendererEl: DatumFormRendererElement | undefined;
  readonly words: BuilderWords;
  readonly canvasFeaturesValue: { readonly tryIt: boolean; readonly logic: boolean };
  /** The canvas's drag and drop, whose marker Move to... borrows. */
  readonly drop: CanvasDrop;
  wordsFor(fallbackLocale: string | undefined): BuilderTextOptions;
  guarded(run: () => void): boolean;
  announce(text: string): void;
}

/** The selection's actions on one canvas; see the module's comment. */
export class CanvasSelection {
  public constructor(private readonly host: CanvasSelectionHost) {}

  /** The Move to... dialog and the keyboard move mode, once their chunk is in. */
  public mover: CanvasMoveType | undefined;
  /**
   * What the Delete prompt on the page names, as it was put up: the controller and what
   * describeDelete said then. The prompt is static markup, so a change under it is checked
   * against this (see {@link syncDeleteConfirm}).
   */
  private deleteConfirmFor: { controller: BuilderController; componentId: string; described: string } | undefined;

  /** See {@link deleteAction}. */
  public deleteActionValue: { componentId: string; label: string; run(): void } | undefined;
  /** Whether the bar's Delete button carries {@link deleteAction}'s words, to be put back when it goes. */
  private deleteRelabelled = false;

  /** The Delete action for the selection now: the mode's (see {@link deleteAction}) when it names it. */
  private deleteActionFor(componentId: string | undefined): { label: string; run(): void } | undefined {
    const action = this.deleteActionValue;
    return action && componentId !== undefined && action.componentId === componentId ? action : undefined;
  }

  /** Words the bar's Delete as the mode's action for the selection, or puts its own words back. */
  public syncDeleteLabel(): void {
    const action = this.deleteActionFor(this.host.ctrl?.selectedComponentId());
    if (!action && !this.deleteRelabelled) {
      return;
    }
    const entry = SELECTION_ACTIONS.find((candidate) => candidate.id === "delete")!;
    for (const button of this.host.root.querySelectorAll<HTMLElement>('[data-selection-action="delete"]')) {
      const label = action ? action.label : this.host.words.text(entry.label);
      button.setAttribute("aria-label", label);
      button.setAttribute("data-tip", action ? action.label : this.host.words.text(entry.tip ?? entry.label));
    }
    this.deleteRelabelled = action !== undefined;
  }

  public runSelectionAction(action: string): void {
    const controller = this.host.ctrl;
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
        this.host.guarded(() => this.withMover((mover) => mover.openDialog(selected)));
        return;
      case "duplicate":
        controller.requestDuplicate(selected);
        return;
      case "logic":
        if (this.host.canvasFeaturesValue.logic) {
          this.host.canvas.dispatchEvent(new CustomEvent<{ componentId: string }>("canvas-add-logic", { detail: { componentId: selected }, bubbles: true, composed: true }));
        }
        return;
      case "delete": {
        // A mode's action standing in for Delete (a placement taken off its step) asks nothing more.
        const replaced = this.deleteActionFor(selected);
        if (replaced) {
          if (!controller.isFixedNode(selected)) {
            replaced.run();
          }
          return;
        }
        this.openDeleteConfirm(selected);
        return;
      }
    }
  }

  /** Delete asks first, with the inspector's own prompt (it names the subtree that goes with it). */
  private openDeleteConfirm(componentId: string): void {
    const controller = this.host.ctrl;
    const host = this.host.root.querySelector<HTMLElement>("[data-canvas-prompt]");
    const pending = controller && !controller.isFixedNode(componentId) ? describeDelete(controller, componentId, this.host.wordsFor(undefined)) : undefined;
    if (!host || !controller || !pending) {
      return;
    }
    host.innerHTML = deleteConfirmHtml(pending, this.host.wordsFor(undefined));
    this.deleteConfirmFor = { controller, componentId, described: JSON.stringify(pending) };
    const dialog = host.querySelector<HTMLDialogElement>("dialog")!;
    if (typeof dialog.showModal === "function") {
      showBuilderModal(dialog);
    } else {
      dialog.setAttribute("open", "");
    }
    dialog.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
  }

  /**
   * Takes the Delete prompt down when the form under it no longer is the one it asked about:
   * another controller on the canvas, a form loaded from scratch (`stale`), or the component it
   * names gone or described differently (renamed, its subtree or what names it changed). The
   * prompt's Delete would otherwise remove whatever has that id now.
   */
  public syncDeleteConfirm(stale = false): void {
    const shown = this.deleteConfirmFor;
    if (!shown) {
      return;
    }
    const controller = this.host.ctrl;
    if (!stale && controller === shown.controller) {
      const id = shown.componentId;
      const now = controller.isFixedNode(id) ? undefined : describeDelete(controller, id, this.host.wordsFor(undefined));
      if (now && JSON.stringify(now) === shown.described) {
        return;
      }
    }
    this.closeDeleteConfirm();
  }

  public closeDeleteConfirm(): void {
    this.deleteConfirmFor = undefined;
    const host = this.host.root.querySelector<HTMLElement>("[data-canvas-prompt]");
    const dialog = host?.querySelector<HTMLDialogElement>("dialog");
    if (!host || !dialog) {
      return;
    }
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    }
    host.innerHTML = "";
    this.host.root.querySelector<HTMLElement>(".canvas-page")?.focus();
  }

  /**
   * A choice field's "No options yet": the field is selected through the unsaved-edits
   * guard, the inspector opened as Enter opens it, and its options editor put up. A selection
   * the guard holds (its prompt is up) goes no further.
   */
  public editOptionsOf(componentId: string): void {
    const controller = this.host.ctrl;
    this.pendingEditOptions = undefined;
    if (!controller?.requestSelect(componentId)) {
      // Held by the unsaved prompt: once Apply or Discard lets the selection land on this
      // component, the options editor follows, so the author clicks the hint once.
      this.pendingEditOptions = componentId;
      return;
    }
    this.openOptionsEditorOn(componentId);
  }

  /** The component whose "No options yet" was clicked while the unsaved prompt held the selection. */
  public pendingEditOptions: string | undefined;

  public openOptionsEditorOn(componentId: string): void {
    this.host.canvas.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
    const scope = this.host.canvas.getRootNode() as ParentNode;
    (scope.querySelector?.(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement | null | undefined)?.editOptions(componentId);
  }

  // --- Move to... and the keyboard move mode ----------------------------------------

  /**
   * The mover, once its chunk is in: `run` gets it then. A load that fails is forgotten (the
   * module's memo retries), and the canvas is as it was; nothing is said for a key press.
   */
  public withMover(run: (mover: CanvasMoveType) => void): void {
    if (this.mover) {
      run(this.mover);
      return;
    }
    void loadMoveUi().then(
      (module) => {
        this.mover ??= new module.CanvasMove(this.moverHost());
        run(this.mover);
      },
      (error: unknown) => console.warn("datum-builder: the Move to… chunk did not load.", error)
    );
  }

  /** What the mover borrows from the canvas: its controller, roots, words and the drag's marker. */
  private moverHost(): CanvasMoveHost {
    return {
      controller: () => this.host.ctrl,
      root: this.host.root,
      previewRoot: () => this.host.canvas.previewRoot(),
      words: () => this.host.words,
      announce: (text) => this.host.announce(text),
      revealComponent: (componentId) => this.host.rendererEl?.revealComponent(componentId),
      showMarker: (zone, before) => {
        if (this.host.drop.activeZone && this.host.drop.activeZone !== zone) {
          this.host.drop.activeZone.removeAttribute("data-db-drag-over");
        }
        this.host.drop.activeZone = zone;
        zone.setAttribute("data-db-drag-over", "");
        const marker = this.host.drop.ensureMarker();
        placeMarker(marker, zone, before, undefined, zone.dataset.axis === "horizontal" ? "horizontal" : "vertical");
        return marker;
      },
      clearMarker: () => this.host.drop.clearDropIndicator(),
      focusCanvas: () => this.host.root.querySelector<HTMLElement>(".canvas-page")?.focus(),
      rtl: () => getComputedStyle(this.host.canvas).direction === "rtl"
    };
  }

  /** Arrow keys walk the components in reading order; the selection says where it landed. */
  public stepSelection(to: "next" | "previous" | "first" | "last" | "in" | "out"): void {
    const controller = this.host.ctrl;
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
      index =
        to === "first" ? 0 : to === "last" ? order.length - 1 : at < 0 ? 0 : Math.min(order.length - 1, Math.max(0, at + (to === "next" ? 1 : -1)));
    }
    const target = order[index]!;
    const go = (): void => {
      if (controller.requestSelect(target.id)) {
        const announce = this.host.root.querySelector<HTMLElement>("[data-canvas-announce]");
        if (announce) {
          // The root that owns its chrome is said as its chrome is named.
          const label = ownsChrome && target === view ? owner.label : target.label || target.id;
          announce.textContent = this.host.words.text("canvas.position", { label, type: target.type, n: index + 1, total: order.length });
        }
      }
    };
    // Through the inspector's guard when it edits on another controller.
    if (target.id === controller.selectedComponentId()) {
      go();
    } else {
      this.host.guarded(go);
    }
  }

  /**
   * Selects `componentId` from a click: through the controller's own guard, and first through
   * {@link selectionGuard} when the selection moves. The component already selected is
   * selected again at once, as the controller does.
   */
  public selectAway(componentId: string | undefined, before?: () => void): void {
    const controller = this.host.ctrl;
    if (!controller) {
      return;
    }
    if (componentId === controller.selectedComponentId()) {
      before?.();
      controller.requestSelect(componentId);
      return;
    }
    this.host.guarded(() => {
      before?.();
      controller.requestSelect(componentId);
    });
  }

}
