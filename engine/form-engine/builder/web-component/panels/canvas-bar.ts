/**
 * Parts of the canvas bar kept in step apart from its paint: a mode's worded actions moved into
 * it, the tools a narrow canvas folds behind one button, whether the bar shows at all, and the
 * stepper through a mode's steps. The canvas draws the bar and calls these, handing itself over
 * as a {@link CanvasInternals}; the state they keep is the canvas's.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { writeText, type CanvasInternals } from "./canvas-shared.js";
import { readingOrder } from "./canvas-selection.js";
import { applyZoom } from "./canvas-pan-zoom.js";

/**
 * Opens or puts away the tools a narrow canvas folds behind one button: opening takes focus to
 * the first of them (the bar is one Tab stop, so the card is reached from its button).
 */
export function toggleCanvasMore(canvas: CanvasInternals, open: boolean, focusToggle = false): void {
  const more = canvas.root.querySelector<HTMLElement>("[data-canvas-more]");
  const bar = canvas.root.querySelector<HTMLElement>("[data-canvas-bar]");
  more?.setAttribute("aria-expanded", String(open));
  bar?.toggleAttribute("data-more-open", open);
  if (open) {
    [...canvas.root.querySelectorAll<HTMLButtonElement>("[data-canvas-more-pop] button")]
      .find((tool) => !tool.disabled && !tool.closest("[hidden]"))
      ?.focus();
  }
  if (focusToggle) {
    more?.focus();
  }
  // A card put away from outside holds the bar's stop on a tool no longer drawn: the stop comes back to the bar.
  canvas.syncCanvasTools?.();
}

export function setModeActions(canvas: CanvasInternals, controls: readonly HTMLElement[], modeLabel?: string): void {
  for (const old of canvas.modeActionsValue) {
    if (!controls.includes(old) && old.getRootNode() === canvas.root) {
      old.remove();
    }
  }
  canvas.modeActionsValue = [...controls];
  canvas.modeActionsLabel = modeLabel;
  // A mode shows and hides its actions as its document allows: the fold's button and the bar follow.
  canvas.modeActionsObserver?.disconnect();
  if (controls.length > 0 && typeof MutationObserver === "function") {
    canvas.modeActionsObserver ??= new MutationObserver(() => applyZoom(canvas));
    for (const control of controls) {
      canvas.modeActionsObserver.observe(control, { attributes: true, attributeFilter: ["hidden"] });
    }
  }
  placeModeActions(canvas);
}

export function placeModeActions(canvas: CanvasInternals): void {
  const tools = canvas.root.querySelector<HTMLElement>("[data-canvas-actions]");
  const tryIt = canvas.root.querySelector<HTMLElement>("[data-try-it]");
  if (!tools || !tryIt) {
    return;
  }
  for (const control of canvas.modeActionsValue) {
    const primary = control.hasAttribute("data-builder-primary");
    control.classList.add(...(primary ? ["canvas-try"] : ["canvas-tool", "canvas-word"]));
    // Moves only what is not already home: re-inserting a focused button would blur it.
    if (primary && control.nextElementSibling !== tryIt) {
      tryIt.before(control);
    } else if (!primary && control.parentElement !== tools) {
      tools.append(control);
    }
  }
  applyZoom(canvas);
}

/**
 * The steps container the stepper walks ("Step 2 of 4 · Business details"): the one
 * around the selection, else the form's first. Its steps are its children.
 */
function stepperSubject(controller: BuilderController): { id: string; steps: NestedTreeNodeView[] } | undefined {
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
function stepperIndex(canvas: CanvasInternals, subject: { id: string; steps: NestedTreeNodeView[] }): number {
  const root = canvas.rendererEl?.shadowRoot;
  const drawn = new Set(
    [...(root?.querySelectorAll<HTMLElement>('.datum-live-container[data-kind="step"][data-container-id]') ?? [])]
      .filter((panel) => !panel.hidden && panel.closest("[hidden]") === null)
      .map((panel) => panel.dataset.containerId)
  );
  const fromMarkup = subject.steps.findIndex((step) => drawn.has(step.id));
  const index = fromMarkup >= 0 ? fromMarkup : (canvas.stepperAt.get(subject.id) ?? 0);
  return Math.min(Math.max(index, 0), subject.steps.length - 1);
}

/**
 * The canvas bar is put away while nothing in it shows (the journey map's surface has its own
 * zoom, no Try it and no steps to walk), so no empty pill is left at the canvas's top corner.
 * The room kept above the page for it goes with it.
 */
export function syncCanvasBarShown(canvas: CanvasInternals): void {
  const bar = canvas.root.querySelector<HTMLElement>("[data-canvas-bar]");
  if (!bar) {
    return;
  }
  const shown =
    canvas.modeActionsValue.some((control) => !control.hidden) ||
    [
      "[data-canvas-stepper]",
      "[data-previewing-note]",
      "[data-canvas-devices]",
      "[data-canvas-zoom]",
      "[data-try-it]"
    ].some((selector) => {
      const part = bar.querySelector<HTMLElement>(selector);
      return part !== null && !part.hidden;
    });
  if (bar.hidden === shown) {
    bar.hidden = !shown;
  }
  // No bar, no row kept for it above the page: the surface (the journey map) starts at the top.
  canvas.root.querySelector<HTMLElement>(".panel--canvas")?.toggleAttribute("data-canvas-bar-shown", shown);
}

export function syncStepper(canvas: CanvasInternals, controller: BuilderController, index?: number): void {
  const stepper = canvas.root.querySelector<HTMLElement>("[data-canvas-stepper]");
  if (!stepper) {
    return;
  }
  // A canvas that walks steps of its own (a journey's, one at a time) says where it is.
  const own = controller.canvasStepper();
  if (own) {
    stepper.hidden = false;
    syncCanvasBarShown(canvas);
    writeText(
      canvas.root.querySelector<HTMLElement>("[data-stepper-text]")!,
      canvas.words.text("canvas.stepper", { n: own.index + 1, total: own.total, label: own.label })
    );
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!.disabled = own.index <= 0;
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!.disabled = own.index >= own.total - 1;
    return;
  }
  const subject = stepperSubject(controller);
  stepper.hidden = subject === undefined;
  syncCanvasBarShown(canvas);
  if (!subject) {
    return;
  }
  const at = index ?? stepperIndex(canvas, subject);
  const step = subject.steps[at]!;
  writeText(
    canvas.root.querySelector<HTMLElement>("[data-stepper-text]")!,
    canvas.words.text("canvas.stepper", { n: at + 1, total: subject.steps.length, label: step.label || step.id })
  );
  stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!.disabled = at === 0;
  stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!.disabled = at >= subject.steps.length - 1;
}

/** Previous or next: the preview opens that step (as its indicator would), the selection stays. */
export function goStep(canvas: CanvasInternals, delta: number): void {
  const controller = canvas.sheetController();
  const own = controller?.canvasStepper();
  if (own) {
    own.go(delta < 0 ? -1 : 1);
    return;
  }
  const subject = controller ? stepperSubject(controller) : undefined;
  if (!controller || !subject) {
    return;
  }
  const next = Math.min(Math.max(stepperIndex(canvas, subject) + delta, 0), subject.steps.length - 1);
  canvas.stepperAt.set(subject.id, next);
  canvas.rendererEl?.revealComponent(subject.steps[next]!.id);
  syncStepper(canvas, controller, next);
}
