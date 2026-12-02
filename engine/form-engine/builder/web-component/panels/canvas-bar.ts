/**
 * Parts of the canvas bar kept in step apart from its paint: a mode's worded actions moved into
 * it, the tools a narrow canvas folds behind one button, whether the bar shows at all, and the
 * stepper through a mode's steps. The canvas draws the bar and holds one of these; what it reads
 * of the canvas is a {@link CanvasBarHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords } from "../../logic/builder-texts.js";
import { DatumFormRendererElement } from "../../../render/web-component/form-renderer-element.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { writeText } from "./canvas-shared.js";
import { readingOrder } from "./canvas-selection.js";
import type { CanvasPanZoom } from "./canvas-pan-zoom.js";

/** What the canvas bar's parts read of the canvas; see {@link CanvasBar}. */
export interface CanvasBarHost {
  readonly root: ShadowRoot;
  readonly words: BuilderWords;
  readonly rendererEl: DatumFormRendererElement | undefined;
  /** The bar's zoom readout, which a mode's actions coming and going redraws. */
  readonly panZoom: CanvasPanZoom;
  /** Puts the canvas bar's one Tab stop right (see `rovingToolbar`); set by the canvas's paint. */
  readonly syncCanvasTools: (() => void) | undefined;
  sheetController(): BuilderController | undefined;
}

/** The canvas bar's parts on one canvas; see the module's comment. */
export class CanvasBar {
  public constructor(private readonly host: CanvasBarHost) {}

  /** The active mode's worded actions in the bar (see {@link setModeActions}), and the mode's name for their folded card. */
  public modeActionsValue: HTMLElement[] = [];
  public modeActionsLabel: string | undefined;
  private modeActionsObserver: MutationObserver | undefined;
  /** Which step the stepper shows, per steps container, until the preview's markup says otherwise. */
  private stepperAt = new Map<string, number>();

  /**
   * Opens or puts away the tools a narrow canvas folds behind one button: opening takes focus to
   * the first of them (the bar is one Tab stop, so the card is reached from its button).
   */
  public toggleCanvasMore(open: boolean, focusToggle = false): void {
    const more = this.host.root.querySelector<HTMLElement>("[data-canvas-more]");
    const bar = this.host.root.querySelector<HTMLElement>("[data-canvas-bar]");
    more?.setAttribute("aria-expanded", String(open));
    bar?.toggleAttribute("data-more-open", open);
    if (open) {
      [...this.host.root.querySelectorAll<HTMLButtonElement>("[data-canvas-more-pop] button")].find((tool) => !tool.disabled && !tool.closest("[hidden]"))?.focus();
    }
    if (focusToggle) {
      more?.focus();
    }
    // A card put away from outside holds the bar's stop on a tool no longer drawn: the stop comes back to the bar.
    this.host.syncCanvasTools?.();
  }

  public setModeActions(controls: readonly HTMLElement[], modeLabel?: string): void {
    for (const old of this.modeActionsValue) {
      if (!controls.includes(old) && old.getRootNode() === this.host.root) {
        old.remove();
      }
    }
    this.modeActionsValue = [...controls];
    this.modeActionsLabel = modeLabel;
    // A mode shows and hides its actions as its document allows: the fold's button and the bar follow.
    this.modeActionsObserver?.disconnect();
    if (controls.length > 0 && typeof MutationObserver === "function") {
      this.modeActionsObserver ??= new MutationObserver(() => this.host.panZoom.applyZoom());
      for (const control of controls) {
        this.modeActionsObserver.observe(control, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    this.placeModeActions();
  }

  public placeModeActions(): void {
    const tools = this.host.root.querySelector<HTMLElement>("[data-canvas-actions]");
    const tryIt = this.host.root.querySelector<HTMLElement>("[data-try-it]");
    if (!tools || !tryIt) {
      return;
    }
    for (const control of this.modeActionsValue) {
      const primary = control.hasAttribute("data-builder-primary");
      control.classList.add(...(primary ? ["canvas-try"] : ["canvas-tool", "canvas-word"]));
      // Moves only what is not already home: re-inserting a focused button would blur it.
      if (primary && control.nextElementSibling !== tryIt) {
        tryIt.before(control);
      } else if (!primary && control.parentElement !== tools) {
        tools.append(control);
      }
    }
    this.host.panZoom.applyZoom();
  }

  /**
   * The steps container the stepper walks ("Step 2 of 4 · Business details"): the one
   * around the selection, else the form's first. Its steps are its children.
   */
  private stepperSubject(controller: BuilderController): { id: string; steps: NestedTreeNodeView[] } | undefined {
    const order = readingOrder(controller.canvasTreeView());
    const byId = new Map(order.map((entry) => [entry.id, entry]));
    let at = controller.selectedComponentId();
    while (at !== undefined) {
      const node = byId.get(at);
      if (node?.type === "steps") {
        break;
      }
      at = controller.parentOf(at)?.parentId;
    }
    const container = (at !== undefined ? byId.get(at) : undefined) ?? order.find((entry) => entry.type === "steps");
    if (!container) {
      return undefined;
    }
    const steps = container.slots.flatMap((slot) => slot.children);
    return steps.length > 0 ? { id: container.id, steps } : undefined;
  }

  /** The step the preview shows for a container: the step drawn (the renderer draws the shown one), else the one last chosen here. */
  private stepperIndex(subject: { id: string; steps: NestedTreeNodeView[] }): number {
    const root = this.host.rendererEl?.shadowRoot;
    const drawn = new Set(
      [...(root?.querySelectorAll<HTMLElement>('.datum-live-container[data-kind="step"][data-container-id]') ?? [])]
        .filter((panel) => !panel.hidden && panel.closest("[hidden]") === null)
        .map((panel) => panel.dataset.containerId)
    );
    const fromMarkup = subject.steps.findIndex((step) => drawn.has(step.id));
    const index = fromMarkup >= 0 ? fromMarkup : (this.stepperAt.get(subject.id) ?? 0);
    return Math.min(Math.max(index, 0), subject.steps.length - 1);
  }

  /**
   * The canvas bar is put away while nothing in it shows (the journey map's surface has its own
   * zoom, no Try it and no steps to walk), so no empty pill is left at the canvas's top corner.
   * The room kept above the page for it goes with it.
   */
  public syncCanvasBarShown(): void {
    const bar = this.host.root.querySelector<HTMLElement>("[data-canvas-bar]");
    if (!bar) {
      return;
    }
    const shown =
      this.modeActionsValue.some((control) => !control.hidden) ||
      ["[data-canvas-stepper]", "[data-previewing-note]", "[data-canvas-devices]", "[data-canvas-zoom]", "[data-try-it]"].some((selector) => {
        const part = bar.querySelector<HTMLElement>(selector);
        return part !== null && !part.hidden;
      });
    if (bar.hidden === shown) {
      bar.hidden = !shown;
    }
    // No bar, no row kept for it above the page: the surface (the journey map) starts at the top.
    this.host.root.querySelector<HTMLElement>(".panel--canvas")?.toggleAttribute("data-canvas-bar-shown", shown);
  }

  public syncStepper(controller: BuilderController, index?: number): void {
    const stepper = this.host.root.querySelector<HTMLElement>("[data-canvas-stepper]");
    if (!stepper) {
      return;
    }
    // A canvas that walks steps of its own (a journey's, one at a time) says where it is.
    const own = controller.canvasStepper();
    if (own) {
      stepper.hidden = false;
      this.syncCanvasBarShown();
      writeText(this.host.root.querySelector<HTMLElement>("[data-stepper-text]")!, this.host.words.text("canvas.stepper", { n: own.index + 1, total: own.total, label: own.label }));
      stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!.disabled = own.index <= 0;
      stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!.disabled = own.index >= own.total - 1;
      return;
    }
    const subject = this.stepperSubject(controller);
    stepper.hidden = subject === undefined;
    this.syncCanvasBarShown();
    if (!subject) {
      return;
    }
    const at = index ?? this.stepperIndex(subject);
    const step = subject.steps[at]!;
    writeText(this.host.root.querySelector<HTMLElement>("[data-stepper-text]")!, this.host.words.text("canvas.stepper", { n: at + 1, total: subject.steps.length, label: step.label || step.id }));
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!.disabled = at === 0;
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!.disabled = at >= subject.steps.length - 1;
  }

  /** Previous or next: the preview opens that step (as its indicator would), the selection stays. */
  public goStep(delta: number): void {
    const controller = this.host.sheetController();
    const own = controller?.canvasStepper();
    if (own) {
      own.go(delta < 0 ? -1 : 1);
      return;
    }
    const subject = controller ? this.stepperSubject(controller) : undefined;
    if (!controller || !subject) {
      return;
    }
    const next = Math.min(Math.max(this.stepperIndex(subject) + delta, 0), subject.steps.length - 1);
    this.stepperAt.set(subject.id, next);
    this.host.rendererEl?.revealComponent(subject.steps[next]!.id);
    this.syncStepper(controller, next);
  }

}
