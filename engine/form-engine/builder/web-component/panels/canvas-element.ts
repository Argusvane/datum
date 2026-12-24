/**
 * The canvas (`<datum-builder-canvas>`): the live form renderer under the builder's chrome. The
 * element draws the sheet, its bar and the selection bar, keeps the preview, the renderer and the
 * canvas hooks in step with the controller, and binds the canvas's listeners. What it delegates
 * sits beside it: Try it (canvas-try.ts), pan and zoom (canvas-pan-zoom.ts), drag and drop
 * (canvas-drop.ts), the selection's actions (canvas-selection.ts) and the bar's mode actions and
 * stepper (canvas-bar.ts).
 */
import {
  BuilderController,
  type BuilderChangeEvent,
  type BuilderChangeReason,
  type CanvasRegionOwner
} from "../../controller/builder-controller.js";
import type { BuilderMode, BuilderTrySession, CanvasSurfaceOptions } from "../shell/builder-modes.js";
import type { PdfConfiguration } from "../../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import { walkNodes } from "../../../core/tree/walk.js";
import type { BuilderTextKey, BuilderTextOptions } from "../../logic/builder-texts.js";
import {
  SEAMLESS_FRAME_ID,
  readFormChromeConfiguration,
  resolveFrame,
  type FormChromeConfiguration
} from "../../../core/schema/form-chrome.js";
import { adoptRootStyles, rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import {
  DATUM_FORM_RENDERER_TAG,
  DatumFormRendererElement,
  defineDatumFormRendererElement,
  isCaretControl,
  type DatumFormActionDetail,
  type RenderHostRuntime
} from "../../../render/web-component/form-renderer-element.js";
import { extendBinding, type LiveBinding } from "../../../render/live/contract.js";
import type { PrintTheme } from "../../../render/print/theme.js";
import { withComponentDrawing, type ComponentDrawing } from "../../../plugins/component-adapters.js";
import { lit } from "../../../render/live/lit.js";
import { bindingById } from "../../../render/live/binding-registry.js";
import { createDatumBinding } from "../../../render/live/datum/options.js";
import { buildCanvasHooks, CANVAS_HOOK_STYLES } from "./canvas-hooks.js";
import { BuilderPreviewRuntime } from "../../preview/builder-preview-runtime.js";
// A type only: a value import from under form-tests/ would put the Tests chunk in the entry.
import type {
  CanvasScenarioShowing,
  TestsAssertSnapshot,
  TestsCanvasRecording,
  TestsRecordListener
} from "../../form-tests/tests-model.js";
import type { BuilderDrawingSource } from "../../property-editor/inspector-model.js";
import { formulaSignatures } from "../../formula/feel-functions.js";
import { FormEventType } from "../../../core/events/event-types.js";
import type {
  TryCheckOutcome,
  TryItController,
  TryItPdfSource,
  TryItServerChecksSource,
  TryShowingGiven,
  TrySubmitOutcome
} from "../../try-it/try-it-types.js";
import { builderTokens, CANVAS_PANEL_STYLES, CANVAS_CHROME_STYLES } from "../shared/styles.js";
import { declaredSlotsByComponent, firstInSlots, slotEmptyHintsByComponent } from "../shared/drop-zones.js";
import { esc } from "../shared/markup.js";
import { rovingToolbar } from "../shared/toolbar-roving.js";
import { kernelJsonAnswers } from "../../../core/state/submittable-fold.js";
import { guardRemoteImages, remoteImageCreationScope } from "../shared/remote-images.js";
import { isRemoteContentConfirmed, newRemoteLoadToken } from "../../remote-content.js";
import { removesReferences, type FormulaFunctionsSource } from "./panel-shared.js";
import { BuilderPanelElement } from "./panel-element.js";
import {
  agentTryIt,
  applyTryHostContext,
  clearTriedAnswers,
  endRecording,
  endShowing,
  endTrySession,
  followShowingRoot,
  onTryClick,
  recordTry,
  renderTryPanel,
  showScenario,
  startTry,
  syncTryDay,
  tryChunkState,
  tryRefresh,
  tryingForm,
  watchSession
} from "./canvas-try.js";
import { writeText, type CanvasInternals } from "./canvas-shared.js";
import {
  applyPan,
  applyZoom,
  bindGestures,
  centerSheetScroll,
  endPan,
  fitIfOverflowing,
  measureLayout,
  observeFit,
  onPanEnd,
  onPanMove,
  onSheetDrag,
  onSheetDragEnd,
  panTo,
  syncSheetRoom,
  zoomTo,
  CANVAS_ZOOM_STEP,
  CANVAS_ZOOM_MAX,
  PAN_STEP,
  type PanRange
} from "./canvas-pan-zoom.js";
import { bindDragDrop, markZones } from "./canvas-drop.js";
import {
  closeDeleteConfirm,
  editOptionsOf,
  openOptionsEditorOn,
  runSelectionAction,
  selectAway,
  stepSelection,
  syncDeleteConfirm,
  syncDeleteLabel,
  withMover,
  readingOrder,
  SELECTION_ACTIONS,
  type CanvasMoveType
} from "./canvas-selection.js";
import { closeQuickAdd, quickAddOpen, syncQuickAdd, toggleQuickAdd } from "./canvas-quick-add.js";
import { nodeBox, observeSelectionPlace, placeSelectionBar, queueSelectionPlace } from "./canvas-selection-place.js";
import { goStep, placeModeActions, setModeActions, syncStepper, toggleCanvasMore } from "./canvas-bar.js";
import { historyKeyStep } from "../shared/history-key.js";

/**
 * The id of the row of a Check answers step's list a press on the step's heading region landed
 * on (`render/live/journey-review.ts` ids each row `<step>__review-<value path>`): the drawn row
 * in the press's path, else, since the region's drawing is inert and an inert element is never a
 * click's target, the smallest row whose box holds the point. `undefined` for a press elsewhere.
 */
function pressedReviewRow(region: HTMLElement, path: readonly HTMLElement[], event: MouseEvent): string | undefined {
  const isRow = (id: unknown): id is string =>
    typeof id === "string" && id.includes("__review-") && !id.endsWith("__error");
  const inPath = path.find((el) => isRow(el.id));
  if (inPath) {
    return inPath.id;
  }
  let best: { id: string; area: number } | undefined;
  for (const el of region.querySelectorAll<HTMLElement>('[id*="__review-"]')) {
    if (!isRow(el.id)) {
      continue;
    }
    const box = el.getBoundingClientRect();
    if (
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom &&
      box.width * box.height > 0
    ) {
      const area = box.width * box.height;
      if (best === undefined || area < best.area) {
        best = { id: el.id, area };
      }
    }
  }
  return best?.id;
}

/**
 * The Try it panel's place: its column on the canvas's end edge, as wide as the inspector, the
 * page making room for it; on a phone, the Results sheet. Here rather than in the chunk so the
 * panel sits right (and says "Starting Try it…") while the chunk loads; the cards' look is the
 * chunk's.
 */
const TRY_PANEL_PLACE_STYLES = `
  .panel--canvas { --db-try-w: min(320px, calc(100% - 2 * var(--db-gap, 12px) - 280px)); }
  /* The Journeys workspace's Try it holds the journey's map: a wider column, which scrolls. */
  .panel--canvas[data-try-journeys] { --db-try-w: min(400px, calc(100% - 2 * var(--db-gap, 12px) - 280px)); }
  .panel--canvas[data-try-shown] { --db-props-w: calc(var(--db-try-w) + var(--db-gap, 12px)); }
  /* Placed physically, as the drawers and the canvas's bars are: the bars clear --db-props-w on the right. */
  .panel--canvas[data-try-shown] { --page-end: calc(var(--db-try-w) + 2 * var(--db-gap, 12px)); }
  .try-panel {
    position: absolute; z-index: var(--db-z-canvas-ui); top: var(--db-gap, 12px); bottom: var(--db-gap, 12px);
    right: var(--db-gap, 12px); width: var(--db-try-w);
    display: flex; flex-direction: column; gap: var(--db-space-2); overflow: auto; pointer-events: none;
    font-family: var(--db-font); font-size: var(--db-text-md); color: var(--db-ink);
  }
  .try-panel[hidden] { display: none; }
  /* A selection action a feature leaves out (the logic one without the logic feature) is not drawn: the button's own display would beat the attribute. */
  .selection-btn[hidden] { display: none; }
  /* Its head is a phone's: elsewhere the panel is a column of cards with no title of its own. */
  .try-sheet-head, .try-grab { display: none; }
  :host([data-phone]) .try-sheet-head {
    display: flex; align-items: center; position: sticky; top: 0; z-index: 1; padding: var(--db-space-2) 0;
    background: var(--db-surface);
  }
  .try-sheet-title { flex: 1; margin: 0; font-size: var(--db-text-xl); font-weight: 600; }
  .try-sheet-title:focus { outline: none; }
  .try-close {
    flex: none; inline-size: 44px; block-size: 44px; padding: 0; border: 0; border-radius: var(--db-radius-pill);
    background: transparent; color: var(--db-ink-muted); display: grid; place-items: center; cursor: pointer;
  }
  .try-close:hover { background: var(--db-surface-hover); color: var(--db-ink); }
  .try-close:focus-visible { outline: 2px solid var(--db-focus); outline-offset: -2px; }
  .try-load {
    pointer-events: auto; flex: none; display: grid; gap: var(--db-space-2); justify-items: start; margin: 0;
    padding: var(--db-space-3) var(--db-space-4); background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card);
    border-radius: var(--db-radius-xl); box-shadow: var(--db-shadow-card); font-size: var(--db-text-sm); color: var(--db-ink-muted);
  }
  .try-load[data-try-load="failed"] { color: var(--db-danger); }
  :host([data-phone]) .try-panel { display: none; }
  :host([data-phone][data-results-open]) .panel--canvas::after {
    content: ""; position: absolute; inset: 0; z-index: 29; background: var(--db-scrim);
  }
  :host([data-phone][data-results-open]) .try-panel:not([hidden]) {
    display: flex; position: absolute; z-index: 30; inset: auto 0 0 0; top: auto; width: auto; max-height: 70%;
    gap: 0; padding: 0 var(--db-space-4) calc(var(--db-space-4) + env(safe-area-inset-bottom, 0px));
    overflow: auto; overscroll-behavior: contain; pointer-events: auto;
    background: var(--db-surface); border-radius: 22px 22px 0 0; box-shadow: var(--db-shadow-drawer);
  }
`;

/** A field's own controls, which a click in edit mode selects rather than works. */

const EDIT_INERT_CONTROLS = "input, select, textarea, button, a, label, summary, option";

/** Everything a person could focus in a field's own markup; edit mode takes it out of the Tab order. */
const FIELD_FOCUSABLES = "input, select, textarea, button, a[href], summary, [tabindex]";

/**
 * The boxes the canvas hooks draw around what is not a component but selects one (a journey
 * step's heading, counter and buttons, whatever binding drew them; canvas-hooks.ts): their
 * drawing is inert and out of the Tab order as a field's leaf is.
 */
const REGION_BOX = ".db-region";

/** The device widths the canvas bar offers: desktop, tablet, phone. */
const DEVICE_WIDTHS: ReadonlyArray<{
  id: "desktop" | "tablet" | "phone";
  label: BuilderTextKey;
  width: number;
  glyph: string;
}> = [
  { id: "desktop", label: "canvas.device.desktop", width: 1280, glyph: "M3 5h18v11H3zM8 20h8M12 16v4" },
  { id: "tablet", label: "canvas.device.tablet", width: 768, glyph: "M6 3h12v18H6zM11 18h2" },
  { id: "phone", label: "canvas.device.phone", width: 390, glyph: "M8 3h8v18H8zM11 18h2" }
];

const strokeIcon = (path: string): string =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;

let canvasDatum: LiveBinding | undefined;

/** One Datum binding for every canvas on the page: the base a tree's own types are laid over when the canvas draws with Datum's. */
function canvasDatumBinding(): LiveBinding {
  return (canvasDatum ??= createDatumBinding());
}

/**
 * The build-mode canvas. It mounts the real `<datum-form-renderer>` over a
 * {@link BuilderPreviewRuntime}, so what the author sees is what the form renders — the same
 * drawing, binding, layout and conditional-visibility behaviour, produced by the same code
 * (the canvas is not a second renderer). The builder's own contribution is chrome: selection outlines, drag handles and
 * drop zones, injected as the live renderer's canvas hooks (`CanvasHooks`) and styled through the renderer's
 * `extraStyles`, so it never displaces a field from where the live form puts it.
 */
/**
 * What Try it tries while a mode's tree is on the canvas: the form, by its own
 * controller, and the mode, for what it adds (`BuilderMode.tryIt`). Set by the shell.
 */
export interface CanvasTryForm {
  controller: BuilderController;
  mode: BuilderMode;
  /** The workspace Try it runs in ("journeys", "pdf"): the PDF card leads in "pdf". */
  workspace?: string | undefined;
}

/** `root`, a tree of the caller's own, with no calculated answer in it. */
function withoutCalculations(root: ComponentNode): ComponentNode {
  walkNodes(root, (node) => {
    if (node.rules?.value !== undefined) {
      // The rules object is the form's own, shared with the copy: replaced, never written.
      const { value: _calculation, ...rules } = node.rules;
      node.rules = rules;
    }
  });
  return root;
}

export class DatumBuilderCanvasElement extends BuilderPanelElement implements TestsCanvasRecording {
  /** The phone tier is the shell's to say: the canvas redraws its chrome when it does. */
  static override get observedAttributes(): string[] {
    return [...BuilderPanelElement.observedAttributes, "data-phone"];
  }

  /**
   * Puts keyboard focus on the canvas: the one Tab stop that holds the form's components (the
   * arrow keys walk them from there), so the palette's "Skip to canvas" lands on the first
   * component's neighbourhood without selecting anything. Whether the canvas took it, which it
   * does not while a mode's surface has hidden the sheet.
   */
  public focusCanvasRegion(): boolean {
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
    if (!page) {
      return false;
    }
    page.focus();
    return this.root.activeElement === page;
  }

  private bound = false;
  private rendererEl: DatumFormRendererElement | undefined;
  private preview: BuilderPreviewRuntime | undefined;
  /** A mode's own surface, shown in the sheet's place while set (see {@link showSurface}). */
  private surfaceEl: HTMLElement | undefined;
  private surfaceStyles: string | undefined;
  /**
   * What the surface on the canvas says about the canvas's own tools: whether the
   * bar's zoom tools drive it (and how) and whether Try it applies. Unset while the sheet shows.
   */
  private surfaceShown:
    | { zoom?: ((to: number | "fit") => void) | undefined; zoomable: boolean; tryable: boolean; selectionBar: boolean }
    | undefined;
  /** Puts the selection bar's and the canvas bar's one Tab stop right at once (see {@link rovingToolbar}). */
  private syncSelectionTools: (() => void) | undefined;
  private syncCanvasTools: (() => void) | undefined;
  /** True once the author chose a zoom for this tree; a fixed sheet's auto-fit then stays out of the way. */
  private zoomChosen = false;
  /** The fixed sheet width last seen, so a different one (another PDF layout) lets the auto-fit act again. */
  private appliedFixedWidth: number | undefined;
  /**
   * Measures the sheet and the room it has: the sheet at its own size, the page's content box.
   * A seam: jsdom has no layout, so a test replaces it with fixed numbers.
   */
  public measureFit: () => { sheetWidth: number; sheetHeight: number; roomWidth: number; roomHeight: number } = () =>
    measureLayout(this.internals);
  // Drag and drop over the sheet: its zones, the marker, the drop (canvas-drop.ts).
  /** Reused insertion marker; positioned imperatively during a drag (no innerHTML churn). */
  private marker: HTMLElement | undefined;
  private activeZone: HTMLElement | undefined;
  /** Each drawn component's place in its slot, read off the tree while a drag is over a zone. */
  private dragPlaces: Map<string, number> | undefined;
  private dropTarget: { parentId: string; slotId: string; index: number } | undefined;
  /** The node whose drag is in flight; the `.db-dragging` class lands on it a tick after
   * `dragstart` (see below), so this must outlive the handler — and be cleared on `dragend`
   * so a drag the browser aborted cannot mark the node after the fact. */
  private dragSourceNode: HTMLElement | undefined;
  /**
   * Where the author has moved the sheet from its centred place, in screen pixels (a drag on
   * empty canvas, a middle-button drag, Shift with an arrow key), and the drag in flight. A
   * translate on the sheet, apart from the page's scroll, so the centring and the zoom keep
   * working as they did: Fit puts the sheet back, as does another mode's tree.
   */
  private panX = 0;
  private panY = 0;
  /** The click that ends a pan is part of it: it must not clear the selection. */
  private panEndedAt = -1;
  /** The preview width most recently applied to the sheet, so a mere re-render (selection,
   * typing) never touches the author's scroll position — only a width *change* re-centers. */
  private appliedSheetWidth: number | undefined;
  /** The selection the preview was last asked to show, so only a *change* of selection opens
   * the tab or step it sits on — see {@link render}. */
  private revealedSelectionId: string | undefined;
  /** The components selected since the last paint, in order: each one's tab or step is opened when it lands. */
  private readonly toReveal: string[] = [];
  /** The controller whose tree the sheet last drew, or passed over while covered, so a move to another's is drawn in one go — see {@link render}. */
  private paintedController: BuilderController | undefined;
  /** Another controller's tree stood here since the last paint, though the one drawn last may be back: it is drawn afresh. */
  private treePassed = false;
  /** Changes were passed over since the last paint ({@link passedOver}). */
  private changesPassed = false;
  /** The preview runtime does not hold the tree and the options as they stand: more than the selection moved since the last paint. */
  private previewBehind = false;
  /** That controller's {@link BuilderController.canvasRevision} when last drawn: another is a sheet of another kind over it. */
  private paintedCanvasRevision: number | undefined;
  /** A change since the last paint added a component (and selected it): the paint scrolls it into view. */
  private addedSincePaint = false;
  /** The scroll that follows an add, until its box is drawn; a later add takes over. */
  private addScroll: object | undefined;
  /** Preview ("Try it"): the form live, the builder's chrome put away. Edit is the default. */
  private previewingValue = false;
  /** Which optional parts of the canvas exist (the builder's `features`); all of them unless the shell says otherwise. */
  private canvasFeaturesValue = { tryIt: true, logic: true };
  // Try it's panel and chunk, a mode's session, Show me and a recording (canvas-try.ts).
  /** How the Try it panel shows the form; the panel's other state lives in the chunk. */
  private tryMode: "interactive" | "readonly" = "interactive";
  private serverChecksValue: TryItServerChecksSource | undefined;
  private tryPdfValue: TryItPdfSource | undefined;
  /** The Try it chunk's controller once the chunk is in, the load in flight, and whether the last load failed. */
  private tryIt: TryItController | undefined;
  private tryLoading: Promise<TryItController | undefined> | undefined;
  private tryLoadFailed = false;
  /** The chunk's CSS, kept so a rebuilt shadow root gets it again (see {@link ensureTryStyles}). */
  private tryCss: string | undefined;
  /** A Try again was pressed: focus moves to the panel's first control when the chunk arrives. */
  private tryRetried = false;
  private trySettingsControllerValue: BuilderController | undefined;
  /** Try it in a mode's workspace: what the shell says is tried there; see {@link tryForm}. */
  private tryFormValue: CanvasTryForm | undefined;
  /** The mode's session while Try it runs one (`BuilderModeTryIt.session`). */
  private trySession: BuilderTrySession | undefined;
  /** Whether the renderer was handed the form's data sources for a session's runtime, so they come off after. */
  private sessionSources = false;
  /** The session's runtime whose changes the Try panel follows, and the way to stop following. */
  private sessionWatch: { runtime: BuilderTrySession["runtime"]; stop: () => void } | undefined;
  /** The mode whose session would not start this Try it: said once, the shared preview tried instead. */
  private sessionFailedFor: BuilderMode | undefined;
  private tryPdfModeValue: (() => BuilderMode | undefined) | undefined;
  /** The zoom of a self-zooming surface (a template's page viewer) as Try it started over it, put back after. */
  private trySurfaceZoom: number | undefined;
  /** The test's step on show, handed by the Tests panel; see {@link showScenario}. */
  private showingValue: CanvasScenarioShowing | undefined;
  /** The tree the showing was set on: an edit replaces it, and the state shown is then not what the test saw. */
  private showingRoot: ComponentNode | undefined;
  /** Set while a paint ends a showing, so {@link restoreShowingGivens} waits for the paint to finish. */
  private givensLater = false;
  /**
   * The givens of the showing on the canvas, as applied: what put them there is undone in
   * reverse when the showing goes, and what the canvas has no seam for is named in the bar.
   */
  private showingGivens:
    | {
        key: string;
        unapplied: TryShowingGiven[];
        locale?: string | undefined;
        hostContext?: Record<string, unknown> | undefined;
        restores: Array<() => void>;
      }
    | undefined;
  /** The Tests panel's listener while the canvas records what is done in Try it. */
  private recordingListener: TestsRecordListener | undefined;
  /** Puts back the preview's day after Try it lent it one; see {@link syncTryDay}. */
  private tryDayUndo: (() => void) | undefined;
  /** The plugin formula functions the host wired; see {@link formulaFunctions}. */
  private formulaFunctionsValue: FormulaFunctionsSource | undefined;
  private pdfConfigurationValue: (() => PdfConfiguration | undefined) | undefined;
  /** The host chrome last handed to the renderer, so an unchanged one is not handed again (every assignment repaints). */
  private appliedChrome: FormChromeConfiguration | undefined;
  /** The sheet's zoom: 1 is the form at its own size. The canvas's for the session, never the definition's. */
  private zoomValue = 1;
  // The sheet's zoom and pan, its gestures and the bar's zoom readout (canvas-pan-zoom.ts).
  private fitObserver: ResizeObserver | undefined;
  private fitObserved: Element | undefined;
  private sheetDrag: { edge: "left" | "right"; startX: number; startW: number; lastW?: number } | undefined;
  private panDrag:
    | {
        pointerId: number;
        startX: number;
        startY: number;
        originX: number;
        originY: number;
        moved: boolean;
        range: PanRange | undefined;
      }
    | undefined;
  private readonly onPanMove = (event: PointerEvent): void => onPanMove(this.internals, event);
  private readonly onPanEnd = (event: PointerEvent): void => onPanEnd(this.internals, event);
  private readonly onSheetDrag = (event: MouseEvent): void => onSheetDrag(this.internals, event);
  private readonly onSheetDragEnd = (): void => onSheetDragEnd(this.internals);
  // A mode's actions in the bar, its folded tools and the stepper (canvas-bar.ts).
  /** The active mode's worded actions in the bar (see {@link setModeActions}), and the mode's name for their folded card. */
  private modeActionsValue: HTMLElement[] = [];
  private modeActionsLabel: string | undefined;
  private modeActionsObserver: MutationObserver | undefined;
  /** Which step the stepper shows, per steps container, until the preview's markup says otherwise. */
  private stepperAt = new Map<string, number>();
  /** Watches the preview's markup so a repaint's fields are taken out of the Tab order again in edit mode. */
  private inertWatch: MutationObserver | undefined;
  /** Stops the remote-picture guard on the renderer's shadow root. */
  private remoteImageGuard: (() => void) | undefined;
  private watchedRoot: ParentNode | undefined;
  /** The renderer element that has the canvas's action and language listeners; a renderer built later takes its own. */
  private boundRenderer: DatumFormRendererElement | undefined;
  /** Names the canvas's load with no controller to name it. */
  private readonly ownLoadToken = newRemoteLoadToken();
  /**
   * Names the document load the canvas shows: the drawn tree's controller's, made afresh on every load so
   * confirmations never carry over, and read by Print too, so one confirmation shows the pictures in both.
   */
  private get loadToken(): string {
    return this.sheetController()?.remoteLoadToken() ?? this.ownLoadToken;
  }
  private inertQueued = false;
  /**
   * What the inspector reads of the form this canvas draws (`BuilderController.setDrawingSource`):
   * the mounted form's adapters, the binding's capability answers and the name it draws under.
   */
  private readonly drawingSource: BuilderDrawingSource = {
    adapterOf: (id) => {
      this.drawMissed();
      return this.rendererEl?.live?.adapterOf(id);
    },
    capabilitiesOf: (type) => this.rendererEl?.capabilitiesOf(type),
    bindingLabel: () => {
      const given = this.rendererEl?.binding;
      const resolved = typeof given === "string" ? bindingById(given) : (given ?? canvasDatumBinding());
      return resolved?.label ?? (typeof given === "string" ? given : "Datum");
    }
  };
  /** What the inspector last read of the selection's drawing, so a draw that moved nothing wakes nothing. */
  private drawingSignal: string | undefined;
  // The selection's actions, the Delete prompt, Move to... and the arrow keys' walk (canvas-selection.ts).
  /** The Move to... dialog and the keyboard move mode, once their chunk is in. */
  private mover: CanvasMoveType | undefined;
  /**
   * What the Delete prompt on the page names, as it was put up: the controller and what
   * describeDelete said then. The prompt is static markup, so a change under it is checked
   * against this (see {@link syncDeleteConfirm}).
   */
  private deleteConfirmFor: { controller: BuilderController; componentId: string; described: string } | undefined;
  /** See {@link deleteAction}. */
  private deleteActionValue: { componentId: string; label: string; run(): void } | undefined;
  /** Whether the bar's Delete button carries {@link deleteAction}'s words, to be put back when it goes. */
  private deleteRelabelled = false;
  /** The component whose "No options yet" was clicked while the unsaved prompt held the selection. */
  private pendingEditOptions: string | undefined;

  constructor() {
    super();
    defineDatumFormRendererElement();
  }

  /**
   * This canvas as the modules that hold parts of its work read and write it
   * ({@link CanvasInternals}): the canvas itself, with the private members they use open to
   * them, so every read, write and call reaches this canvas's own.
   */
  private get internals(): CanvasInternals {
    return this as unknown as CanvasInternals;
  }

  public override set controller(controller: BuilderController | undefined) {
    this.previewBehind ||= controller !== this.ctrl;
    super.controller = controller;
    // Another controller's tree under the prompt (a mode switch): it named a component of the old one.
    syncDeleteConfirm(this.internals);
    this.mover?.syncDialog();
  }

  public override get controller(): BuilderController | undefined {
    return super.controller;
  }

  protected override onControllerChange(reason: BuilderChangeReason, event?: BuilderChangeEvent): void {
    // A selection changes what is drawn around the form, never what the form is.
    this.previewBehind ||= reason !== "select";
    if (event?.live) {
      // A formula box still being typed into (the inspector's Logic tab): the draft changed,
      // but a half-written rule is nothing to preview by. The panel that made the write sends
      // a plain `edit` when the author leaves the box, and the preview catches up then.
      return;
    }
    if (reason === "add") {
      this.addedSincePaint = true;
    }
    // A form loaded from scratch is another form, even where an id and its label are the same.
    syncDeleteConfirm(this.internals, reason === "init");
    this.mover?.syncDialog();
    if (this.pendingEditOptions !== undefined && !this.ctrl?.unsavedChangesPrompt()) {
      // The prompt that held the hint's selection is gone. Apply and Discard follow with a
      // selection event (which settles the target); Keep editing and a refused Apply send none,
      // so a target still unselected a microtask on is stale and would open the options editor
      // on some later, ordinary selection of that field.
      const target = this.pendingEditOptions;
      queueMicrotask(() => {
        if (this.pendingEditOptions === target && this.ctrl?.selectedComponentId() !== target) {
          this.pendingEditOptions = undefined;
        }
      });
    }
    super.onControllerChange(reason, event);
  }

  /**
   * Brings a component just added into view once the preview draws it: a
   * palette click puts it where the selection is, or at the end of the form, often below the
   * pane. "Nearest", so a drop — under the pointer already — scrolls nothing.
   */
  /**
   * The quick add card for the place after the selection, under its box: A on the canvas and
   * the selection toolbar's Add after, the keyboard's way to the + on its bottom edge. `returnTo`
   * (the toolbar's button) takes focus back when the card is put away.
   */
  public readonly openAddAfter = (returnTo?: HTMLElement): void => {
    const controller = this.ctrl;
    const selected = controller?.selectedComponentId();
    if (!controller || selected === undefined || selected === controller.canvasRootId() || this.previewingValue) {
      return;
    }
    const box = nodeBox(this.internals, selected);
    if (!box) {
      return;
    }
    const open = (): void => {
      if (box.isConnected && this.ctrl?.selectedComponentId() === selected) {
        toggleQuickAdd(this.internals, { id: selected, before: false }, box, this.iconSet(), returnTo);
      }
    };
    // Where the new one goes (the component's bottom edge) out of view: scrolled to first, the
    // card opened under it once the scroll has run (a scroll closes an open card).
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
    const room = page?.getBoundingClientRect();
    const bottom = box.getBoundingClientRect().bottom;
    if (
      page &&
      room &&
      room.height > 0 &&
      (bottom > room.bottom - 48 || bottom < room.top + 48) &&
      !quickAddOpen(this.internals)
    ) {
      page.scrollTop += bottom - (room.top + room.height * 0.4);
      requestAnimationFrame(open);
      return;
    }
    open();
  };

  private scrollToAdded(componentId: string): void {
    const token = (this.addScroll = {});
    // An add the unsaved-edits prompt held (the quick add's, the palette's) runs on its Apply,
    // and the prompt goes with focus in it: the keyboard comes to the canvas, where the new
    // component is selected, not the page's body.
    requestAnimationFrame(() => {
      const doc = this.ownerDocument;
      if (this.addScroll === token && (doc.activeElement === null || doc.activeElement === doc.body)) {
        this.root.querySelector<HTMLElement>(".canvas-page")?.focus({ preventScroll: true });
      }
    });
    let ticks = 0;
    const step = (): void => {
      if (this.addScroll !== token) {
        return;
      }
      const box = nodeBox(this.internals, componentId);
      if (box) {
        (box as Partial<HTMLElement>).scrollIntoView?.({ block: "nearest", inline: "nearest" });
        return;
      }
      if ((ticks += 1) < 40) {
        setTimeout(step, 25);
      }
    };
    setTimeout(step, 0);
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    // A sheet drag in flight when the canvas leaves the document must not leave its window
    // listeners behind.
    window.removeEventListener("mousemove", this.onSheetDrag);
    window.removeEventListener("mouseup", this.onSheetDragEnd);
    this.sheetDrag = undefined;
    this.fitObserver?.disconnect();
    this.fitObserver = undefined;
    this.fitObserved = undefined;
    this.inertWatch?.disconnect();
    this.inertWatch = undefined;
    this.remoteImageGuard?.();
    this.remoteImageGuard = undefined;
    this.watchedRoot = undefined;
    endPan(this.internals);
    // A mode's session goes with the canvas: its answers kept, its runtime disposed.
    endTrySession(this.internals);
  }

  /** How far the sheet is moved from its centred place, in screen pixels. */
  public get pan(): { x: number; y: number } {
    return { x: this.panX, y: this.panY };
  }

  /** Moves the sheet to an offset from its centred place, in screen pixels; `(0, 0)` centres it again. */
  public panTo(x: number, y: number): void {
    panTo(this.internals, x, y);
  }

  /**
   * The active mode's worded tools on the canvas's row, from the shell (its primary action,
   * Preview PDF, is on the shell's bar beside Try it): before the zoom, which a narrow canvas
   * folds behind its one button. The elements are the
   * mode's own, moved here, never copied; `modeLabel` names the folded card.
   */
  public setModeActions(controls: readonly HTMLElement[], modeLabel?: string): void {
    setModeActions(this.internals, controls, modeLabel);
  }

  /** The canvas's zoom, 1 at the form's own size. */
  public get zoom(): number {
    return this.zoomValue;
  }

  /**
   * Zooms the sheet: a scale (held between a quarter and double), or "fit" for the whole sheet
   * in the page, never above its own size. CSS zoom, so the page scrolls the scaled sheet and
   * every click, drop and scroll into view lands where it is drawn. Fit is the one place the
   * canvas measures, when asked.
   */
  public zoomTo(value: number | "fit" | "fit-width"): void {
    // The quick add's card hangs on a + the zoom is about to move.
    closeQuickAdd(this.internals, false);
    zoomTo(this.internals, value);
  }

  /**
   * A fixed sheet wider than the canvas is zoomed to fit its width, on first show and after each
   * resize, until the author chooses a zoom. A zoom the auto-fit set comes off again
   * when the room allows. A surface (the PDF's pages, the journey map) fits itself.
   */
  public fitIfOverflowing(): void {
    fitIfOverflowing(this.internals);
  }

  /** The canvas's dialogs (the delete question, Move to...) close as their Cancel does; the sheet is not drawn again for them. */
  public override closeDialogs(): void {
    closeDeleteConfirm(this.internals);
    this.mover?.closeDialog();
  }

  /** Says a change in the canvas's live region (the zoom's level, where the selection landed). */
  private announce(text: string): void {
    const region = this.root.querySelector<HTMLElement>("[data-canvas-announce]");
    if (region) {
      region.textContent = text;
    }
  }

  /**
   * The shadow root the previewed form lives in. The canvas mounts a real
   * `<datum-form-renderer>`, so the rendered fields sit one boundary deeper than the panel's
   * own root — this is the supported way in for a host that needs to inspect or measure them.
   * A canvas that is {@link covered} draws what it missed first (the form's draw lands as any
   * change's does, see `painted`).
   */
  public previewRoot(): ShadowRoot | undefined {
    this.drawMissed();
    return this.rendererEl?.shadowRoot ?? undefined;
  }

  /**
   * The design-time runtime backing the preview, once the canvas has a controller: over the form as
   * it stands, so a canvas that is {@link covered} takes the edits it missed first. The canvas's
   * own code reads the field, never this: a read must not draw a canvas nobody asked about.
   */
  public previewRuntime(): BuilderPreviewRuntime | undefined {
    if (this.previewBehind || !this.preview) {
      this.drawMissed();
    }
    return this.preview;
  }

  /**
   * Whether the canvas previews the form ("Try it"): its fields take input and
   * its rules run, nothing is selected, and the builder's chrome — outlines, grips, the selection
   * bar — is put away. Off (edit, the default), a field is one click target and the canvas is one
   * Tab stop, its fields out of the Tab order.
   */
  public get previewing(): boolean {
    return this.previewingValue;
  }

  public set previewing(value: boolean) {
    if (value === this.previewingValue) {
      return;
    }
    this.previewingValue = value;
    if (!value) {
      // Back to editing ends a recording, what it held back sent first.
      endRecording(this.internals);
      this.tryIt?.clearSubmit();
      // Back to editing ends a test's step on show, the panel told once.
      endShowing(this.internals);
    }
    this.dispatchEvent(
      new CustomEvent<{ previewing: boolean }>("canvas-preview-change", {
        detail: { previewing: value },
        bubbles: true,
        composed: true
      })
    );
    this.paint();
  }

  /**
   * The optional parts of the canvas that exist (the builder's `features`): the Try it
   * panel (the answers, the checks, Submit, Preview PDF — and its chunk) and the selection bar's
   * Add logic. All of them unless the shell says otherwise. The bar's Edit / Preview toggle is
   * the canvas's own and stays: without `tryIt` it shows the form live, with its rules running,
   * and no panel beside it. Turning the panel off with one up takes it down.
   */
  public get canvasFeatures(): { readonly tryIt: boolean; readonly logic: boolean } {
    return this.canvasFeaturesValue;
  }

  public set canvasFeatures(value: { tryIt?: boolean | undefined; logic?: boolean | undefined }) {
    const next = { tryIt: value.tryIt !== false, logic: value.logic !== false };
    if (next.tryIt === this.canvasFeaturesValue.tryIt && next.logic === this.canvasFeaturesValue.logic) {
      return;
    }
    this.canvasFeaturesValue = next;
    this.paint();
  }

  /**
   * The server's checks the Try it panel can run (a host's WebAssembly sandbox): in
   * hand, or a loader called the first time the author turns the validator on. Unset,
   * the panel says the page provides none and checks in the browser alone.
   */
  public get serverChecks(): TryItServerChecksSource | undefined {
    return this.serverChecksValue;
  }

  public set serverChecks(value: TryItServerChecksSource | undefined) {
    if (value === this.serverChecksValue) {
      return;
    }
    this.serverChecksValue = value;
    // The validator's state is the chunk's: a controller already made starts over, one not yet made reads the value when it is.
    if (this.tryIt) {
      this.tryIt.serverChecksChanged();
    } else {
      renderTryPanel(this.internals);
    }
  }

  /**
   * The controller whose Submitting in Try it settings the form's Submit follows (the shell sets
   * the form's own); unset, the canvas's.
   */
  public get trySettingsController(): BuilderController | undefined {
    return this.trySettingsControllerValue;
  }

  public set trySettingsController(value: BuilderController | undefined) {
    this.trySettingsControllerValue = value;
  }

  /**
   * What Try it tries while a mode's tree is on the canvas: the shell sets it as Try
   * it starts there (inside `canvas-preview-change`, which the `previewing` setter dispatches
   * before it paints) and clears it as Try it ends. No paint of its own: the `previewing`
   * setter's paint draws the form in the mode's tree's place, and the mode's tree again after.
   */
  public get tryForm(): CanvasTryForm | undefined {
    return this.tryFormValue;
  }

  public set tryForm(value: CanvasTryForm | undefined) {
    this.tryFormValue = value;
  }

  /**
   * The definition's `pdf` block for Try it's fallback Preview PDF, through the canvas's own
   * renderer: the preview hands it to the PDF it renders, which prints the layout the answers
   * choose. The shell sets one only on a page with no PDF mode, whose
   * `tryIt.pdf` otherwise prints (it alone resolves a layout's templates and images).
   */
  public set pdfConfigurationSource(value: (() => PdfConfiguration | undefined) | undefined) {
    this.pdfConfigurationValue = value;
  }

  public get pdfConfigurationSource(): (() => PdfConfiguration | undefined) | undefined {
    return this.pdfConfigurationValue;
  }

  /** The mode lending `tryIt.pdf` (the PDF designer), read on every Preview PDF: it prints from every workspace. Set by the shell. */
  public set tryPdfMode(value: (() => BuilderMode | undefined) | undefined) {
    this.tryPdfModeValue = value;
  }

  public get tryPdfMode(): (() => BuilderMode | undefined) | undefined {
    return this.tryPdfModeValue;
  }

  /**
   * A mode's session changed what it shows (a journey moved on, restarted, was edited live): the
   * Try panel is drawn again, and the renderer takes the session's runtime when it is a new one.
   */
  public tryRefresh(): void {
    tryRefresh(this.internals);
  }

  /**
   * Clear answers from outside the Try panel (the PDF preview dialog's Clear): the
   * panel's own when its chunk is in, else the shared store emptied and a session started over.
   */
  public clearTriedAnswers(): void {
    // Clearing draws the form: as it stands, once.
    this.drawMissed();
    clearTriedAnswers(this.internals);
  }

  // --- An agent's way into Try it ------------------------------------------
  // Each is what the person's own control does or reads, with the outcome handed back; none is
  // called on a page without the agent tools, and none changes what the person's controls do.

  /**
   * The runtime Try it tries now: a mode's session's (a journey's, page by page) while one runs,
   * else the canvas's preview; `undefined` while the canvas edits rather than tries.
   *
   * @internal
   */
  public triedRuntime(): RenderHostRuntime | undefined {
    return this.previewingValue ? (this.trySession?.runtime ?? this.preview) : undefined;
  }

  /**
   * Resolves once what Try it shows is drawn: a mode's session started (a journey's preview, its
   * chunk in, `BuilderTrySession.ready`), then the renderer's paint of it.
   *
   * @internal
   */
  public async tryReady(): Promise<void> {
    await this.trySession?.ready?.();
    await this.rendererEl?.painted();
  }

  /**
   * The journey page id of the node a page runs under in the session tried; `undefined` with no
   * session (the preview runs pages under their own ids) or no such page node.
   *
   * @internal
   */
  public tryPageIdOf(nodeId: string): string | undefined {
    return this.trySession?.pageIdOf?.(nodeId);
  }

  /**
   * The node a journey page runs under in the session tried, from its page id; `undefined` with
   * no session or no such page.
   *
   * @internal
   */
  public tryNodeIdOf(pageId: string): string | undefined {
    return this.trySession?.nodeIdOf?.(pageId);
  }

  /**
   * Check now, as the panel's button does (loading the chunk first), with what it found. Rejects
   * with the `try-it` feature off (no chunk is asked for), when the chunk cannot be loaded (the
   * panel then says so with Try again), and when Try it is not on, or ended while the chunk came.
   *
   * @internal
   */
  public async agentTryCheck(): Promise<TryCheckOutcome> {
    const tryIt = await agentTryIt(this.internals, "check");
    return tryIt.check();
  }

  /**
   * The form's Submit in Try it (loading the chunk first), quiet while the person's focus is
   * outside the canvas; see `TryItController.submitForAgent`. Rejects as
   * {@link agentTryCheck} does: the feature off, the chunk not loaded, Try it not on or ended
   * while the chunk came (as the person's own Submit queued on the load is dropped then).
   *
   * @internal
   */
  public async agentTrySubmit(): Promise<TrySubmitOutcome | { state: "busy" }> {
    const tryIt = await agentTryIt(this.internals, "Submit");
    return tryIt.submitForAgent();
  }

  /**
   * The next page change of the form tried takes no focus while the person's focus is outside
   * it (the renderer's `quietNextPageFocus`); the returned release ends the quiet once the move
   * settles. A no-op release while there is no renderer.
   *
   * @internal
   */
  public quietTriedPageFocus(): () => void {
    return this.rendererEl?.quietNextPageFocus() ?? (() => undefined);
  }

  /**
   * The value path of the box the person is typing in on the form tried (a text box, a text
   * area: `isCaretControl`), while the document has focus and Try it is on; `undefined` otherwise.
   * A select, a checkbox or a button that has focus is not typing.
   *
   * @internal
   */
  public focusedTriedPath(): string | undefined {
    if (!this.previewingValue || typeof document === "undefined" || !document.hasFocus()) {
      return undefined;
    }
    const field = this.rendererEl?.shadowRoot?.activeElement ?? null;
    if (field === null) {
      return undefined;
    }
    let deepest: Element = field;
    while (deepest.shadowRoot?.activeElement) {
      deepest = deepest.shadowRoot.activeElement;
    }
    if (!(deepest instanceof HTMLElement) || !isCaretControl(deepest)) {
      return undefined;
    }
    // From the box in the renderer's tree: closest() from inside a theme control's own shadow root would never reach it.
    return (
      field.closest<HTMLElement>("[data-value-path]")?.dataset.valuePath ??
      field.closest<HTMLElement>("[data-component-id]")?.dataset.componentId
    );
  }

  /**
   * Whether the canvas records Try it for the Tests panel (Record).
   *
   * @internal
   */
  public tryRecording(): boolean {
    return this.recordingListener !== undefined;
  }

  /**
   * Whether a test's step is on show (Show me).
   *
   * @internal
   */
  public tryShowing(): boolean {
    return this.showingValue !== undefined;
  }

  /**
   * Whether the person turned Try it's server checks on in the panel; `"off"` before the chunk is in.
   *
   * @internal
   */
  public tryServerChecks(): "off" | "on" {
    return this.tryIt?.serverChecksOn() === true ? "on" : "off";
  }

  /**
   * Hears every Submit in Try it, the person's and an agent's (`builder-try-submit`), until the
   * returned function is called.
   *
   * @internal
   */
  public onTrySubmit(listener: (outcome: TrySubmitOutcome) => void): () => void {
    const heard = (event: Event): void => {
      listener((event as CustomEvent<TrySubmitOutcome>).detail);
    };
    this.addEventListener("builder-try-submit", heard);
    return () => this.removeEventListener("builder-try-submit", heard);
  }

  /**
   * Where the Try it chunk stands for this canvas: `"off"` with the `try-it` feature off,
   * `"loading"` while a load is in flight, `"failed"` after the last load failed (until a Try
   * again or an agent's call loads it), `"ready"` once its controller is made, or before any
   * load: the first Try it, or an agent's check or Submit, loads it.
   *
   * @internal
   */
  public tryChunkState(): "ready" | "loading" | "failed" | "off" {
    return tryChunkState(this.internals);
  }

  /** The test's step on show on the canvas, if any (Show me). */
  public get scenarioShowing(): CanvasScenarioShowing | undefined {
    return this.showingValue;
  }

  /**
   * Shows a test's step on the canvas (Show me): Try it on, the tried
   * answers replaced by the step's `values` (by component id, as the preview's `setValue` takes
   * them), and the Try bar naming the step with Step back, Step forward and Stop showing. The
   * panel owns the replay and calls again with the next step. `undefined` forgets the showing and
   * leaves the answers and Try it as they are. The showing also ends, the panel told once through
   * its `onStop`, on Back to editing and on an edit of the form under it.
   */
  public showScenario(showing: CanvasScenarioShowing | undefined): void {
    showScenario(this.internals, showing);
  }

  /** Whether the canvas records for the Tests panel (Record). */
  public get recording(): boolean {
    return this.recordingListener !== undefined;
  }

  /**
   * Record: turns Try it on if it is off and reports what the author does
   * in it to `listener` (the Try it chunk turns the tried runtime's settled events into
   * `TestsRecordEvent`s), the Try bar reading "Recording" with Stop recording, until the returned
   * function is called. Stop recording in the bar, Clear answers and Back to editing end it from
   * this side; `canvas-record-change` (bubbling, composed) says so, as it says a start. A second
   * recording replaces the first.
   */
  public recordTry(listener: TestsRecordListener): () => void {
    return recordTry(this.internals, listener);
  }

  /** Assert this: the tried runtime's fields, page and last Submit now; `undefined` while Try it is off. */
  public assertSnapshot(): TestsAssertSnapshot | undefined {
    return this.previewingValue ? this.tryIt?.assertSnapshot() : undefined;
  }

  /**
   * Whether {@link assertSnapshot} would give a form now, without building one: the Tests panel
   * asks on every paint whether to offer Assert this, and a snapshot is every field's state.
   */
  public get assertReady(): boolean {
    return this.previewingValue && this.tryIt !== undefined && (this.trySession?.runtime ?? this.preview) !== undefined;
  }

  /** The controller whose tree the sheet draws: the form's while a mode's workspace is tried, else the canvas's. */
  private sheetController(): BuilderController | undefined {
    return tryingForm(this.internals)?.controller ?? this.ctrl;
  }

  /** The surface in the sheet's place, as the bar's tools see it: none while the form is tried over a mode's. */
  private shownSurface(): typeof this.surfaceShown {
    return tryingForm(this.internals) ? undefined : this.surfaceShown;
  }

  /** What the Try it panel's Preview PDF renders with; unset, the panel offers no PDF. */
  public get tryPdf(): TryItPdfSource | undefined {
    return this.tryPdfValue;
  }

  /**
   * The plugin formula functions the host wired (`FormulaFunctionRegistry`, or anything shaped
   * like one): the canvas preview parses a rule calling one and, when the source carries the
   * evaluators (`functions()`), works it out as the form will. Set by the shell; a source set
   * after the preview was built reaches it too.
   */
  public set formulaFunctions(value: FormulaFunctionsSource | undefined) {
    if (this.formulaFunctionsValue === value) {
      return;
    }
    this.formulaFunctionsValue = value;
    this.preview?.setFunctions(this.pluginFunctions(), formulaSignatures(value));
  }

  public get formulaFunctions(): FormulaFunctionsSource | undefined {
    return this.formulaFunctionsValue;
  }

  /** The wired functions' evaluators, when the source carries them; see {@link FormulaFunctionsSource.functions}. */
  private pluginFunctions(): Record<string, (args: unknown[]) => unknown> | undefined {
    const source = this.formulaFunctionsValue;
    return source !== undefined && typeof source.functions === "function" ? source.functions() : undefined;
  }

  /** The print theme Try it's Print draws with (the shell's `printTheme`). */
  public set printTheme(value: PrintTheme | undefined) {
    this.printThemeValue = value;
    if (this.rendererEl) {
      this.rendererEl.printTheme = value;
    }
  }

  public get printTheme(): PrintTheme | undefined {
    return this.printThemeValue;
  }

  private printThemeValue: PrintTheme | undefined;

  /** Sets up a renderer of the Print workspace's as this canvas's is drawn: the binding and its files, never written into the form. */
  public configurePrintRenderer(renderer: DatumFormRendererElement): void {
    if (!this.ctrl) {
      return;
    }
    const binding = this.canvasBindingOf(this.ctrl);
    if (renderer.binding !== binding) {
      renderer.binding = binding;
    }
    const assets = this.ctrl.canvasAssets();
    if (renderer.assets !== assets) {
      renderer.assets = assets;
    }
  }

  public set tryPdf(value: TryItPdfSource | undefined) {
    this.tryPdfValue = value;
    if (this.rendererEl) {
      // Support in hand goes to the renderer now; a loader, on the first Preview PDF.
      this.rendererEl.pdfProvider = typeof value === "object" ? value.provider : undefined;
      this.rendererEl.pdfFonts = typeof value === "object" ? value.fonts : undefined;
    }
    renderTryPanel(this.internals);
  }

  /** Component ids the preview is currently hiding, for the properties panel's Tree tab. */
  public hiddenComponentIds(): ReadonlySet<string> {
    const hidden = new Set<string>();
    for (const [id, state] of this.previewRuntime()?.effectiveStatesMap() ?? []) {
      if (!state.visible) {
        hidden.add(id);
      }
    }
    return hidden;
  }

  /**
   * What goes by every change, not by the last one, for a change passed over while covered: a
   * keyboard move ends, each selection has its tab or step opened in its turn, and a mode's tree
   * that came and went leaves the sheet to be drawn afresh. An add there scrolls nothing and takes
   * no focus: the author is at work elsewhere. Another controller's tree, or a change of what the
   * form is drawn with (another binding, its files), is drawn at once: the renderer mounts for it,
   * and files and data sources load, so the form must be ready when the canvas is back.
   */
  protected override passedOver(): void {
    this.mover?.end(true);
    this.addedSincePaint = false;
    this.changesPassed = true;
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    if (controller !== this.paintedController) {
      this.paintedController = controller;
      this.treePassed = true;
      this.toReveal.length = 0;
    }
    this.followSelection(controller);
    const renderer = this.rendererEl;
    if (
      renderer &&
      (this.treePassed ||
        renderer.binding !== this.canvasBindingOf(controller) ||
        renderer.assets !== controller.canvasAssets())
    ) {
      this.drawMissed();
    }
  }

  /** Notes a change of selection, whose tab or step the next paint opens. */
  private followSelection(controller: BuilderController): void {
    const selectedId = controller.selectedComponentId();
    if (selectedId === this.revealedSelectionId) {
      return;
    }
    this.revealedSelectionId = selectedId;
    if (selectedId === undefined) {
      return;
    }
    const before = this.toReveal.indexOf(selectedId);
    if (before >= 0) {
      this.toReveal.splice(before, 1);
    }
    this.toReveal.push(selectedId);
  }

  protected render(): void {
    // A change from anywhere else (an edit, an undo, a click, Try it) ends a keyboard move.
    this.mover?.end(true);
    syncQuickAdd(this.internals);
    const changesPassed = this.changesPassed;
    this.changesPassed = false;
    const edited = this.previewBehind;
    this.previewBehind = false;
    if (!this.ctrl) {
      this.root.innerHTML = `${rootStyleMarkup(this.root, "panel", builderTokens())}<div class="panel"><p class="empty">${esc(this.words.text("shell.noController"))}</p></div>`;
      this.rendererEl = undefined;
      this.watchRenderer();
      this.preview = undefined;
      endTrySession(this.internals);
      return;
    }
    /*
     * Try it in a mode's workspace draws the FORM: its tree, theme, renderers and
     * chrome in the mode's tree's place, by the form's controller. That controller differing
     * from the one painted last is what takes the renderer off its runtime below, so the form
     * arrives whole, and the mode's tree comes back whole after.
     */
    const trying = tryingForm(this.internals);
    const controller = trying?.controller ?? this.ctrl;
    /*
     * Another kind of tree on the sheet — another mode's controller (the form's, a PDF
     * layout's, a journey's), or this one set up with other component definitions — comes with
     * renderers and a theme of its own. The renderer paints at once on every property it is
     * handed, over the model it built last, so handing them over one at a time drew the old
     * tree with the new renderers: a journey's nodes under the form's, each type reported on
     * the console as unknown on every switch. Taken off its runtime meanwhile, it builds once,
     * from the new tree, with everything new. An edit on the same tree keeps the runtime, and
     * with it the tab or step the author had open.
     */
    const otherTree = this.treePassed || controller !== this.paintedController;
    this.treePassed = false;
    const swapping = this.rendererEl !== undefined && otherTree;
    /*
     * The same controller drawing its tree as another sheet (a journey step in its cards' place:
     * `canvasRoot`, `canvasView` or `canvasJourneyView` swapped) is drawn in one go too, the
     * renderer off its runtime meanwhile. It is the same author's sheet, though: the pan, the
     * zoom and the fitted width stay as they were, and so does a test being shown.
     */
    const canvasRevision = controller.canvasRevision();
    const detaching =
      swapping || (this.rendererEl !== undefined && !otherTree && canvasRevision !== this.paintedCanvasRevision);
    this.paintedCanvasRevision = canvasRevision;
    this.paintedController = controller;
    if (detaching && !swapping) {
      this.rendererEl!.runtime = undefined;
    }
    if (swapping) {
      this.rendererEl!.runtime = undefined;
      // Another tree is drawn where the sheet sits centred.
      this.panX = 0;
      this.panY = 0;
      // Another tree is the author's to zoom afresh; a fixed sheet is fitted again below.
      this.zoomChosen = false;
      this.appliedFixedWidth = undefined;
      const ownZoom = this.surfaceShown?.zoom;
      if (!trying && !ownZoom) {
        // Try it ended with no such viewer left to give its zoom back to.
        this.trySurfaceZoom = undefined;
      }
      if (trying && ownZoom && this.trySurfaceZoom === undefined) {
        // Try it over a page viewer that zooms itself: its zoom is kept for after, and
        // the form drawn at as near it as the sheet's own zoom goes.
        this.trySurfaceZoom = this.zoomValue;
        this.zoomValue = Math.min(this.zoomValue, CANVAS_ZOOM_MAX);
        applyZoom(this.internals);
      } else if (!trying && ownZoom && this.trySurfaceZoom !== undefined) {
        // Back to editing: the viewer and the readout agree on the zoom it had.
        this.zoomValue = this.trySurfaceZoom;
        this.trySurfaceZoom = undefined;
        applyZoom(this.internals);
        ownZoom(this.zoomValue);
      } else if (this.zoomValue !== 1) {
        // At its own size too: a PDF page's zoom (a phone's Fit) never carries into the form,
        // whose phone canvas has no zoom to take it back with. A designer fits its
        // own page again once drawn.
        this.zoomValue = 1;
        applyZoom(this.internals);
      } else {
        applyPan(this.internals);
      }
    }

    // The panel shell is built once; thereafter only the preview repaints, so the renderer
    // element (and the caret inside whatever field is focused) survives every edit.
    if (!this.rendererEl) {
      const icons = this.iconSet();
      const t = (key: BuilderTextKey, params?: Record<string, string | number>): string =>
        esc(this.words.text(key, params));
      // `data-canvas-bar` is the row along the sheet's top edge: the preview widths and a mode's worded tools at
      // its start (folded behind one button on a narrow canvas), the steps at its middle, the zoom at its end.
      this.root.innerHTML = `
        ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${CANVAS_PANEL_STYLES}${TRY_PANEL_PLACE_STYLES}`)}
        ${adoptRootStyles(this.root, "icons", icons.css) ? "" : `<style data-icon-css>${icons.css ?? ""}</style>`}
        <div class="panel panel--canvas">
          <p id="canvas-keys" class="sr-only">${t("canvas.keys")}</p>
          <p class="sr-only" aria-live="polite" data-canvas-announce></p>
          <div class="canvas-bar-zone" data-canvas-bar-zone>
            <div class="canvas-bar" data-canvas-bar role="toolbar" aria-label="${t("canvas.bar")}">
              <button type="button" class="canvas-tool canvas-more" data-canvas-more aria-expanded="false" aria-controls="canvas-more-pop" aria-label="${t("canvas.previewWidth")}" data-tip="${t("canvas.previewWidth")}">${strokeIcon("M5 12h.01M12 12h.01M19 12h.01")}</button>
              <span class="canvas-more-pop" id="canvas-more-pop" data-canvas-more-pop>
              <span class="canvas-devices" data-canvas-devices role="group" aria-label="${t("canvas.previewWidth")}">${DEVICE_WIDTHS.map(
                (device) =>
                  `<button type="button" class="canvas-tool" data-device-width="${device.width}" aria-label="${t(device.label)}" data-tip="${t(device.label)}" aria-pressed="false">${strokeIcon(device.glyph)}</button>`
              ).join("")}</span>
              <span class="canvas-actions" data-canvas-actions></span>
              </span>
              <span class="canvas-mid" data-canvas-mid>
              <span class="canvas-stepper" data-canvas-stepper hidden>
                <button type="button" class="canvas-tool" data-stepper-go="-1" aria-label="${t("canvas.stepPrev")}" data-tip="${t("canvas.stepPrev")}">${strokeIcon("M15 18l-6-6 6-6")}</button>
                <span class="canvas-stepper-text" data-stepper-text aria-live="polite"></span>
                <button type="button" class="canvas-tool" data-stepper-go="1" aria-label="${t("canvas.stepNext")}" data-tip="${t("canvas.stepNext")}">${strokeIcon("M9 18l6-6-6-6")}</button>
              </span>
              <span class="canvas-previewing" data-previewing-note hidden>${t("canvas.previewing")}</span>
              </span>
              <span class="canvas-zoom" data-canvas-zoom role="group" aria-label="${t("canvas.zoom")}">
                <button type="button" class="canvas-tool" data-canvas-zoom-go="out" aria-label="${t("canvas.zoomOut")}" data-tip="${t("canvas.zoomOutTip")}">${strokeIcon("M5 12h14")}</button>
                <button type="button" class="canvas-tool" data-canvas-zoom-go="in" aria-label="${t("canvas.zoomIn")}" data-tip="${t("canvas.zoomInTip")}">${strokeIcon("M12 5v14M5 12h14")}</button>
                <button type="button" class="canvas-tool canvas-zoom-word" data-canvas-zoom-go="fit" aria-label="${t("canvas.fitLabel")}" data-tip="${t("canvas.fitTip")}">${t("canvas.fit")}</button>
                <button type="button" class="canvas-tool canvas-zoom-word" data-canvas-zoom-go="actual" data-canvas-zoom-level aria-label="${t("canvas.actualLabel")}" data-tip="${t("canvas.actualTip")}">100%</button>
              </span>
            </div>
          </div>
          <div class="canvas-page" tabindex="0" role="group" aria-label="${t("canvas.page")}"
            aria-describedby="canvas-keys" aria-roledescription="canvas">
            <div data-drop-error></div>
            <div class="canvas-surface">
              <div class="sheet-grip" data-sheet-grip="left" title="${t("canvas.gripTitle")}"></div>
              <div class="sheet-grip" data-sheet-grip="right" title="${t("canvas.gripTitle")}"></div>
              <${DATUM_FORM_RENDERER_TAG} data-preview></${DATUM_FORM_RENDERER_TAG}>
              <p class="canvas-empty-root" data-canvas-empty-root hidden></p>
            </div>
            <div class="canvas-mode-surface" data-canvas-surface hidden></div>
          </div>
          <div class="canvas-room" data-canvas-room aria-hidden="true"></div>
          <div class="selection-zone" data-selection-zone hidden>
            <div class="selection-bar" role="toolbar" data-selection-bar>
              <button type="button" class="selection-btn selection-edit" data-selection-edit aria-label="${t("canvas.edit")}" data-tip="${t("canvas.editTip")}" hidden>${strokeIcon("M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z")}</button>
              <span class="selection-name" data-selection-name></span>
              ${SELECTION_ACTIONS.map(
                (action) =>
                  `<button type="button" class="selection-btn" data-selection-action="${action.id}" aria-label="${t(action.label)}" data-tip="${t(action.tip ?? action.label)}">${strokeIcon(action.glyph)}</button>`
              ).join("")}
            </div>
          </div>
          <aside class="try-panel" data-try-panel aria-label="${t("canvas.tryIt")}" hidden></aside>
          <div data-canvas-prompt></div>
        </div>`;
      this.rendererEl = this.root.querySelector(`[data-preview]`) as DatumFormRendererElement;
      // Each bar is one Tab stop, arrows between its tools.
      this.syncCanvasTools = rovingToolbar(this.root.querySelector<HTMLElement>("[data-canvas-bar]")!, "button", true);
      this.syncSelectionTools = rovingToolbar(this.root.querySelector<HTMLElement>("[data-selection-bar]")!);
      // A mode's actions handed over before the bar was drawn.
      placeModeActions(this.internals);
      this.rendererEl.printTheme = this.printThemeValue;
      // The drag grips are drawn inside the renderer's shadow root, so the set's CSS goes there too.
      this.rendererEl.extraStyles = CANVAS_CHROME_STYLES + CANVAS_HOOK_STYLES + (icons.css ?? "");
      // A remote picture of the definition is held as it is drawn, not once it is on the page (the
      // browser asks for it the moment it has a `src`); the guard on the shadow root draws its button.
      this.rendererEl.creationScope = remoteImageCreationScope(
        () => isRemoteContentConfirmed(this.loadToken),
        () => this.ownerDocument
      );
      const functions = this.pluginFunctions();
      this.preview = new BuilderPreviewRuntime(controller.snapshot(), {
        ...(controller.dataSourceResolver() ? { dataSourceResolver: controller.dataSourceResolver() } : {}),
        ...(controller.dataSources() ? { dataSources: controller.dataSources() } : {}),
        // The plugin formula functions the host wired, so a rule calling one works on the canvas.
        ...(functions !== undefined ? { functions } : {}),
        signatures: formulaSignatures(this.formulaFunctionsValue),
        locale: controller.currentLocale(),
        // The form's translations and the host's catalog, so the canvas words every text in the
        // preview language; refreshed below as the controller's map changes.
        ...(controller.translations() !== undefined ? { translations: controller.translations() } : {}),
        ...(controller.translationCatalog() !== undefined
          ? { translationCatalog: controller.translationCatalog() }
          : {}),
        // The form's locales, for a switcher the author placed in the form's chrome.
        localization: () => controller.localization(),
        // The PDF designer's layouts, so Try it's Preview PDF prints the one the answers choose.
        pdfConfiguration: () => this.pdfConfigurationValue?.(),
        // The host's row cap (the form's controller's, whichever tree is drawn): Add stops where the host's form does.
        rowsCap: (this.trySettingsControllerValue ?? this.ctrl).rowsCap()
      });
      this.rendererEl.runtime = this.preview;
      // Try it's Preview PDF renders through the host's provider.
      if (typeof this.tryPdfValue === "object") {
        this.rendererEl.pdfProvider = this.tryPdfValue.provider;
        this.rendererEl.pdfFonts = this.tryPdfValue.fonts;
      }
      // The Try it panel follows the answers as they are typed.
      this.preview.events().subscribe(FormEventType.COMPONENT_CHANGED, () => this.tryIt?.answersChanged());
      this.bind();
    }
    this.watchRenderer();
    observeSelectionPlace(this.internals);
    this.syncSurface();

    // `previewSnapshot` is the committed tree with any uncommitted properties-panel draft laid
    // over it, so typing a label is visible here before Save writes it. Taken once: the sheet's
    // width may be read off the same tree below.
    // A tree owner may hand the canvas a copy of its own (`canvasSnapshot`).
    const previewRoot = controller.canvasSnapshot();
    // The journey page the tree is drawn as (`undefined`: the whole form), from the controller drawn.
    const journeyView = controller.canvasJourneyView();
    const preview = this.preview;
    // A mode's session runs the form its own way while it is tried, ended as Try it
    // ends: its answers land while the store still holds the form's tree, before the designer's.
    if (!trying) {
      endTrySession(this.internals);
      this.sessionFailedFor = undefined;
    }
    if (preview) {
      // Keeps the design-time values the author typed; only the tree and locale change. The
      // locale is the canvas's own (the bar's language, the chrome's switcher), whichever tree.
      // The journey page the tree is drawn as, from the controller drawn (never a tried form's
      // mode's): taken with the tree, so a change of either is drawn once.
      if (!preview.setFormRoot(previewRoot, { journeyView }) && changesPassed) {
        // Calculations that feed one another: the preview goes on drawing the last tree it could
        // work out, and one passed over it never saw. Drawn without its calculations instead, so
        // the other edits made meanwhile show.
        preview.setFormRoot(withoutCalculations(controller.canvasSnapshot()), { journeyView });
      }
      followShowingRoot(this.internals, otherTree);
      // A test shown with its own `given locale` keeps that language while it is shown.
      preview.setLocale(this.showingGivens?.locale ?? this.ctrl.currentLocale());
      preview.setDataSourceResolver(controller.dataSourceResolver());
      preview.setDataSources(controller.dataSources());
      preview.setRowsCap((this.trySettingsControllerValue ?? this.ctrl).rowsCap());
      // A Languages Apply or a wording edit replaces the map: the canvas follows without a tree reset.
      preview.setTranslations(controller.translations());
      preview.setTranslationCatalog(controller.translationCatalog());
      // The host values Try it's Settings gave (preview state, never in the form): what `host.` rules read.
      applyTryHostContext(this.internals, preview);
    }
    // Made as Try it starts, seeded from the one set of answers. One that will not start is said
    // once, and the shared preview is tried instead.
    if (trying && !this.trySession && preview && this.sessionFailedFor !== trying.mode && trying.mode.tryIt?.session) {
      try {
        const seed = preview.state();
        this.trySession = trying.mode.tryIt.session(
          kernelJsonAnswers(seed.values as Record<string, unknown>),
          seed.dirty
        );
        watchSession(this.internals, this.trySession);
        applyTryHostContext(this.internals, preview);
      } catch (error) {
        this.sessionFailedFor = trying.mode;
        console.warn(
          `datum-builder: the "${trying.mode.id}" mode's Try it did not start; the form is tried on the canvas's preview.`,
          error
        );
      }
    }
    if (preview) {
      syncTryDay(this.internals, preview);
    }
    // Each of the renderer's inputs only when it changed: every assignment draws again (a binding
    // or its files mount the form again), and a commit whose draft the canvas already previewed
    // changes none of them but the hooks. Preview shows exactly what a person would see: nothing
    // a rule hides.
    const renderer = this.rendererEl;
    // The binding the form's element would draw with, as the host and the picker set it, under
    // the builder's scheme; a designer's own types laid over it. Never written into the form.
    const binding = this.canvasBindingOf(controller);
    if (renderer.binding !== binding) {
      renderer.binding = binding;
    }
    // The inspector reads how the form is drawn through the controller it edits with.
    controller.setDrawingSource(this.drawingSource);
    if (this.ctrl !== controller) {
      this.ctrl.setDrawingSource(this.drawingSource);
    }
    // A design system's files: a stylesheet that cannot be fetched draws the form element's
    // alert in the canvas's place, as it does in the live form.
    const assets = controller.canvasAssets();
    if (renderer.assets !== assets) {
      renderer.assets = assets;
    }
    const scheme = controller.canvasColorScheme();
    if (renderer.colorScheme !== scheme) {
      renderer.colorScheme = scheme;
    }
    // The canvas's chrome while editing; none while previewing or trying, where the form is a person's.
    const hooks = this.previewingValue ? undefined : this.buildHooks(controller);
    if (renderer.canvasHooks !== hooks) {
      renderer.canvasHooks = hooks;
    }
    // The root has no node of its own: its selection outline hangs on its drop zone.
    renderer.toggleAttribute(
      "data-db-root-selected",
      hooks !== undefined && controller.selectedComponentId() === controller.canvasRootId()
    );
    const showHidden = this.previewingValue ? false : controller.showHiddenComponents();
    if (renderer.showHiddenComponents !== showHidden) {
      renderer.showHiddenComponents = showHidden;
    }
    // A data grid is its header and one template row of drop zones while the form is built
    //: the children stay addressable by their own
    // ids, so selection and drops work. Preview and Try it draw the real rows.
    const gridRows: "entries" | "template" = this.previewingValue ? "entries" : "template";
    if (renderer.dataGridRows !== gridRows) {
      renderer.dataGridRows = gridRows;
    }
    renderer.toggleAttribute("data-previewing", this.previewingValue);
    // The host chrome the View panel previews under: a frame, the form's parts kept or left out.
    const chrome = controller.previewChrome();
    if (chrome !== this.appliedChrome) {
      this.appliedChrome = chrome;
      renderer.chrome = chrome;
    }
    // A session's runtime knows no data sources of the builder's: the form's go on the renderer
    // (as the journey preview's did), and come off again with the session.
    const sessionSources = this.trySession !== undefined ? controller.dataSources() : undefined;
    if (this.trySession !== undefined || this.sessionSources) {
      if (renderer.dataSources !== sessionSources) {
        renderer.dataSources = sessionSources;
      }
      this.sessionSources = this.trySession !== undefined;
    }
    const runtime = this.trySession?.runtime ?? preview;
    if (runtime && (detaching || renderer.runtime !== runtime)) {
      this.rendererEl.runtime = runtime;
    }

    // A component the author has just selected — by a click, a drop, the palette, the tree
    // dropdown — is shown: the tab or step it sits on opens once the repaint that draws it
    // lands. A step dropped into a `steps` container is the case that made this necessary:
    // never the container's first, it arrived hidden, its drop zone nowhere to be seen. Only
    // a *change* of selection does this — editing the selected component's properties
    // repaints too, and must not pull the canvas back from a step the author opened to look at
    // (the renderer keeps that step across the repaint on its own).
    // Not while the form is tried over a mode's tree: the selection is the mode's, kept for after.
    if (!trying) {
      this.followSelection(controller);
      const selected = this.toReveal.splice(0);
      const last = selected.at(-1);
      const inPlace = changesPassed && !detaching;
      let again = edited || !inPlace;
      for (const id of selected) {
        // Coming back, what the form had drawn already is opened now, not once the draw has landed:
        // a slow data source would hold the tab back while the author looks on. After an edit, and
        // from the first one not drawn yet, each is asked for again all the same, so that they open
        // in order over the form as edited (a step open for being the first may be moved).
        const shown = inPlace && this.rendererEl.live?.reveal(id) === true;
        again ||= !shown;
        if (again || id === last) {
          this.rendererEl.revealComponent(id);
        }
      }
      if (last !== undefined && this.addedSincePaint) {
        this.scrollToAdded(last);
      }
    }
    this.addedSincePaint = false;
    if (changesPassed) {
      // The canvas is coming back: never a frame of the form as it was.
      this.rendererEl.drawBeforeFrame();
    }

    this.syncCanvasChrome(controller);
    // Once this change is drawn: the drop zones, the leaves out of the Tab order and the sheet's
    // colour follow it, even when the draw changed no element (a selection moving, a hook set).
    const drawn = this.rendererEl;
    void drawn.painted().then(
      () => {
        if (this.rendererEl === drawn) {
          this.queueEditInertness();
        }
      },
      () => undefined
    );

    const errorSlot = this.root.querySelector("[data-drop-error]");
    if (errorSlot) {
      errorSlot.innerHTML = controller.dropError
        ? `<p class="note drop-error" data-tone="${controller.dropErrorTone()}" role="alert">${esc(controller.dropError)}</p>`
        : "";
    }

    // A tree that fixes its own sheet width (BuilderControllerOptions.sheetWidth — the PDF
    // designer's page) takes the sheet away from the author: the width follows the tree, and
    // the picker, readout and drag grips are put away rather than shown disabled.
    const fixedWidth = controller.sheetWidth(previewRoot);
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    if (surface) {
      const width = fixedWidth ?? (controller.previewWidths() ? controller.previewWidth() : undefined);
      // The chosen width is the sheet's real width, not a cap — picking a device wider than
      // the pane must still change the preview (the page scrolls sideways to show it), and
      // the form inside resizes with the sheet either way. A fixed width is the *form's*:
      // the attribute switches the sheet to content-box so its padding wraps that width.
      surface.toggleAttribute("data-sheet-fixed", fixedWidth !== undefined);
      // A different fixed width (another layout's paper) lets the auto-fit act afresh.
      // Not while a surface is shown: the sheet is not drawn, and leaving the surface fits it.
      const refit = this.surfaceEl === undefined && fixedWidth !== this.appliedFixedWidth;
      if (refit) {
        this.appliedFixedWidth = fixedWidth;
        this.zoomChosen = false;
      }
      surface.style.width = width === undefined ? "" : `${width}px`;
      surface.style.maxWidth = width === undefined ? "" : "none";
      if (width !== this.appliedSheetWidth) {
        this.appliedSheetWidth = width;
        syncSheetRoom(this.internals, surface);
        centerSheetScroll(this.internals);
      }
      for (const grip of surface.querySelectorAll<HTMLElement>("[data-sheet-grip]")) {
        grip.hidden = fixedWidth !== undefined || !controller.previewWidths();
      }
      // The chrome drawn on the sheet (selection ring, drop line, hover outline) is judged against
      // the sheet, not the builder's page: the sheet's scheme is the one the form is drawn in
      // (canvasColorScheme), and syncSheetScheme() sets it on the renderer when it differs from
      // the builder's own. The sheet's colour is read off the drawn form after each draw.
      this.sheetScheme = scheme;
      this.syncSheetScheme();
      // A form that draws its own frame previews it on a flush sheet — the sheet's
      // border and shadow go, its fill stays — so the author sees one frame, the form's. A
      // journey step is drawn on a root carrying the form's configuration (the controller's own
      // root is the journey's), so its frame is read from what is drawn.
      const frame = resolveFrame(
        controller.previewChrome(),
        readFormChromeConfiguration((journeyView !== undefined ? previewRoot : controller.snapshot()).configuration)
      );
      surface.classList.toggle("canvas-surface--flush", frame !== SEAMLESS_FRAME_ID);
      observeFit(this.internals);
      if (refit) {
        this.fitIfOverflowing();
      }
    }
  }

  /**
   * Puts `data-sheet-scheme` on the renderer when the sheet's scheme differs from the builder's,
   * so CANVAS_CHROME_STYLES re-pins the on-sheet tokens only where the builder's own
   * palette would sit on the wrong paper: a dark builder over a light sheet, or the reverse. The
   * builder's scheme is the inline `--db-color-scheme` the shell writes on this host (absent is
   * light); the sheet's is the scheme the form is drawn in (`canvasColorScheme()`) as the last
   * paint read it. The same scheme leaves the attribute off and the chrome keeps the builder's
   * palette. The shell calls it after it writes the builder's theme, because the builder's scheme can
   * change with no repaint of the canvas.
   */
  public syncSheetScheme(): void {
    const renderer = this.rendererEl;
    if (!renderer) {
      return;
    }
    const sheet = this.sheetScheme;
    const builder = this.style.getPropertyValue("--db-color-scheme").trim().toLowerCase() === "dark" ? "dark" : "light";
    if (sheet !== builder) {
      renderer.setAttribute("data-sheet-scheme", sheet);
    } else {
      renderer.removeAttribute("data-sheet-scheme");
    }
  }

  /** The scheme the form was drawn in as the last paint read it (`canvasColorScheme()`). */
  private sheetScheme: "light" | "dark" = "light";

  /**
   * The canvas's row (device widths, steps, zoom) and the selection bar, drawn from
   * the controller: in one fixed place each, never attached to a field, so no geometry is measured.
   */
  private syncCanvasChrome(controller: BuilderController): void {
    const previewing = this.previewingValue;
    // The bar stays for every tree and surface: a fixed sheet gives up only the device
    // widths, and a surface says for itself whether zoom and Try it apply.
    const fixedSheet = controller.sheetWidth() !== undefined;
    const surface = this.shownSurface();
    const tryable = surface ? surface.tryable : true;
    const zone = this.root.querySelector<HTMLElement>("[data-canvas-bar-zone]");
    if (zone) {
      zone.hidden = false;
    }
    const canvasPane = this.root.querySelector<HTMLElement>(".panel--canvas");
    canvasPane?.toggleAttribute("data-canvas-bar-shown", zone !== null && !zone.hidden);
    const width = controller.previewWidth();
    for (const button of this.root.querySelectorAll<HTMLElement>("[data-device-width]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.deviceWidth) === width));
    }
    const devices = this.root.querySelector<HTMLElement>("[data-canvas-devices]");
    if (devices) {
      // A fixed page (a PDF layout) has no devices to try it on, nor has a surface in the sheet's place.
      devices.hidden = previewing || fixedSheet || surface !== undefined || !controller.previewWidths();
    }
    applyZoom(this.internals);
    // Try it's panel: shown while trying, unless the surface in the sheet's place has no Try it,
    // or the `try-it` feature is left out: the form is then previewed with no panel, and no chunk asked for.
    const showTry = previewing && tryable && this.canvasFeaturesValue.tryIt;
    const tryPanel = this.root.querySelector<HTMLElement>("[data-try-panel]");
    if (tryPanel && tryPanel.hidden === showTry) {
      tryPanel.hidden = !showTry;
      canvasPane?.toggleAttribute("data-try-shown", showTry);
      if (!showTry) {
        this.tryIt?.clearSubmit();
      }
      renderTryPanel(this.internals);
    }
    // The column's width follows the workspace tried (the Journeys one draws the map in its card).
    canvasPane?.toggleAttribute("data-try-journeys", showTry && tryingForm(this.internals)?.workspace === "journeys");
    const mode = showTry ? this.tryMode : "interactive";
    if (this.rendererEl && this.rendererEl.mode !== mode) {
      this.rendererEl.mode = mode;
    }
    const note = this.root.querySelector<HTMLElement>("[data-previewing-note]");
    if (note) {
      note.hidden = !previewing;
    }
    this.root.querySelector(".panel--canvas")?.toggleAttribute("data-previewing", previewing);
    // The stepper walks the tree drawn: the form's while it is tried over a mode's.
    syncStepper(this.internals, this.sheetController() ?? controller);

    // The phone tier: the renderer hides the drag grips, the selection bar gains Edit.
    const phone = this.hasAttribute("data-phone");
    this.rendererEl?.toggleAttribute("data-phone", phone);
    const edit = this.root.querySelector<HTMLElement>("[data-selection-edit]");
    if (edit) {
      edit.hidden = !phone;
    }
    const selected = controller.selectedComponentId();
    const selectionZone = this.root.querySelector<HTMLElement>("[data-selection-zone]");
    if (!selectionZone) {
      return;
    }
    // A surface with a selection bar of its own (the journey map's selected step) has the canvas's left off.
    const showBar =
      !previewing &&
      selected !== undefined &&
      selected !== controller.canvasRootId() &&
      surface?.selectionBar !== false;
    selectionZone.hidden = !showBar;
    canvasPane?.toggleAttribute("data-selection-shown", showBar);
    if (!showBar) {
      return;
    }
    const node = readingOrder(controller.canvasTreeView()).find((entry) => entry.id === selected);
    const name = node?.label || selected;
    const bar = this.root.querySelector<HTMLElement>("[data-selection-bar]")!;
    bar.setAttribute("aria-label", this.words.text("canvas.selected", { name }));
    writeText(this.root.querySelector<HTMLElement>("[data-selection-name]")!, name);
    edit?.setAttribute("aria-label", this.words.text("canvas.editName", { name }));
    const place = controller.parentOf(selected);
    const count = place ? controller.slotChildCount(place.parentId, place.slotId) : 0;
    const fixedNode = controller.isFixedNode(selected);
    const disable = (id: string, off: boolean): void => {
      const button = bar.querySelector<HTMLButtonElement>(`[data-selection-action="${id}"]`);
      if (button) {
        button.disabled = off;
      }
    };
    // Add logic is Logic's (the `logic` feature): without it the bar has no such button.
    const logicButton = bar.querySelector<HTMLButtonElement>('[data-selection-action="logic"]');
    if (logicButton) {
      logicButton.hidden = !this.canvasFeaturesValue.logic;
    }
    // A phone adds with its bottom bar's Add (after the selection too): its bar keeps the room for Delete.
    const addButton = bar.querySelector<HTMLButtonElement>('[data-selection-action="add"]');
    if (addButton) {
      addButton.hidden = phone;
    }
    disable("up", fixedNode || !place || place.index === 0);
    disable("down", fixedNode || !place || place.index >= count - 1);
    // Where it may go is worked out when asked: the dialog says so when it is nowhere.
    disable("move", fixedNode || !place);
    disable("duplicate", fixedNode);
    // Add after is off where nothing may follow (a type of its own slot only, all of them there).
    disable(
      "add",
      !place ||
        !controller.offeredTypes().some((entry) => entry.type !== "form" && controller.fitsAfter(selected, entry.type))
    );
    disable("delete", fixedNode);
    // A mode's action standing in for Delete words the button ("Take off this step").
    syncDeleteLabel(this.internals);
    // Keep the bar's one Tab stop on an enabled button, the one last used where it still is.
    this.syncSelectionTools?.();
    // Over the selected component: placed now, and again once the form under it has repainted.
    placeSelectionBar(this.internals);
    queueSelectionPlace(this.internals);
  }

  /**
   * Edit mode: every focusable thing in the fields' own markup leaves the Tab
   * order, so the canvas is one Tab stop and the arrow keys walk the components; the pointer is
   * kept off the controls by CSS. Preview puts them all back. Run after every repaint of the preview.
   */
  private applyEditInertness(): void {
    const root = this.rendererEl?.shadowRoot;
    if (!root) {
      return;
    }
    if (this.previewingValue) {
      for (const element of root.querySelectorAll<HTMLElement>("[data-db-inert]")) {
        const before = element.dataset.dbInert;
        if (before === "") {
          element.removeAttribute("tabindex");
        } else if (before !== undefined) {
          element.setAttribute("tabindex", before);
        }
        element.removeAttribute("data-db-inert");
      }
      return;
    }
    // A journey step's heading and buttons are in a box of the step's own (REGION_BOX), not a
    // component's: taken out of the Tab order the same way.
    for (const element of root.querySelectorAll<HTMLElement>(`.db-node, ${REGION_BOX}`)) {
      for (const focusable of element.querySelectorAll<HTMLElement>(FIELD_FOCUSABLES)) {
        if (focusable.closest(".db-handle")) {
          continue;
        }
        // A binding that binds `tabindex` (a tab list's roving stop) writes it again on a
        // redraw: what it wrote is the value preview restores, and it leaves the Tab order
        // again. An element already out of it is left as it is.
        const current = focusable.getAttribute("tabindex");
        if (focusable.hasAttribute("data-db-inert") && current === "-1") {
          continue;
        }
        focusable.setAttribute("data-db-inert", current ?? "");
        focusable.setAttribute("tabindex", "-1");
      }
    }
  }

  /**
   * The sheet in the form's own page colour (see .canvas-surface): the binding's surface lands
   * on the drawn form inside the renderer's shadow root, so it is read off there after a draw.
   * A transparent form (Datum's light look) leaves the sheet its own white.
   */
  private syncSheetColour(): void {
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    const form = this.rendererEl?.shadowRoot?.querySelector("form");
    if (!surface) {
      return;
    }
    const colour = form && typeof getComputedStyle === "function" ? getComputedStyle(form).backgroundColor.trim() : "";
    const painted =
      colour !== "" && !colour.includes("var(") && colour !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(colour);
    if (painted) {
      surface.style.setProperty("--db-sheet-bg", colour);
    } else {
      surface.style.removeProperty("--db-sheet-bg");
    }
  }

  /**
   * Wakes the inspector when the draw that just landed moved how the selection is drawn: its
   * adapter (the first draw of a component just added, a binding picked) or what the binding
   * answers for its type. Said once per change and component, since the inspector may have read a
   * component before its first draw landed; it compares the answers with those it drew.
   */
  private syncDrawing(controller: BuilderController): void {
    if (this.covered && this.owesPaint) {
      // An earlier draw landed late: what it drew is behind, and nobody sees it. The paint to come says it.
      return;
    }
    const id = controller.selectedComponentId();
    const drawn = controller.drawingOf(id);
    const signal = JSON.stringify([id ?? null, controller.drawnByLine(id) ?? null, drawn?.answers ?? null]);
    if (signal !== this.drawingSignal) {
      this.drawingSignal = signal;
      controller.drawingChanged();
    }
  }

  private queueEditInertness(): void {
    if (this.inertQueued) {
      return;
    }
    this.inertQueued = true;
    queueMicrotask(() => {
      this.inertQueued = false;
      this.applyEditInertness();
      markZones(this.internals);
      queueSelectionPlace(this.internals);
      this.syncSheetColour();
      const controller = this.sheetController();
      if (controller) {
        syncStepper(this.internals, controller);
        this.syncDrawing(controller);
      }
    });
  }

  /** The selection bar's and the keyboard's actions on the selected component. */
  /**
   * The selection bar's actions by name (`up`, `down`, `duplicate`, `logic`, `delete`), for the
   * command palette: the same guarded paths, Delete's confirmation included.
   */
  public runAction(action: "up" | "down" | "move" | "duplicate" | "logic" | "delete"): void {
    runSelectionAction(this.internals, action);
  }

  /** See {@link selectionGuard}. */
  private selectionGuardValue: ((run: () => void) => boolean) | undefined;

  /**
   * What the canvas asks before a request that takes the selection out of the inspector's sight
   *: another selection (a click, a region's click, the keyboard walk, Escape, a click on
   * empty canvas), a removal, Move to.... The shell sets it while the mode on the page inspects
   * on another controller than the canvas's (a form field placed on a journey step, edited on the
   * form's controller): `run` then waits for that component's unsaved edits to be answered in the
   * inspector, which the canvas's own controller knows nothing of. Answers whether `run` ran now.
   * Unset (the Form canvas, a canvas used on its own): every request runs at once, as always.
   * Setting it paints nothing.
   */
  public get selectionGuard(): ((run: () => void) => boolean) | undefined {
    return this.selectionGuardValue;
  }

  public set selectionGuard(value: ((run: () => void) => boolean) | undefined) {
    this.selectionGuardValue = value;
  }

  /** Runs `run` through {@link selectionGuard}, or at once without one. */
  private guarded(run: () => void): boolean {
    const guard = this.selectionGuardValue;
    if (!guard) {
      run();
      return true;
    }
    return guard(run);
  }

  /**
   * What the selection bar's Delete (and the Delete key) does for the selection named, when a
   * mode says so (`BuilderInspectorAction.deleteLabel`): "Take off this step" for a form
   * field placed on a journey step, run with no delete confirmation (it takes away a placement,
   * one undo step, nothing of the form). The shell sets it for the selection as it moves, `run`
   * already behind its guard. For any other selection, or unset, Delete is as always. Setting it
   * paints nothing: the bar's button is reworded in place.
   */
  public get deleteAction(): { componentId: string; label: string; run(): void } | undefined {
    return this.deleteActionValue;
  }

  public set deleteAction(value: { componentId: string; label: string; run(): void } | undefined) {
    this.deleteActionValue = value;
    syncDeleteLabel(this.internals);
  }

  protected override onSelectionChange(): void {
    super.onSelectionChange();
    const pending = this.pendingEditOptions;
    if (pending === undefined) {
      return;
    }
    this.pendingEditOptions = undefined;
    // Only the selection the click asked for; any other (Keep editing, another click) drops it.
    // A microtask on: the inspector hears the same selection and takes its subject first.
    if (this.ctrl?.selectedComponentId() === pending) {
      queueMicrotask(() => openOptionsEditorOn(this.internals, pending));
    }
  }

  /**
   * Shows a mode's surface in the sheet's place — a populated PDF's pages — or,
   * with `undefined`, the sheet again. The page around it keeps scrolling; the panels beside
   * the canvas stay where they are.
   */
  /**
   * Puts a mode's surface (a PDF's pages) in place of the sheet, with the mode's
   * stylesheet beside it: the surface lands inside this panel's shadow root, which the
   * shell's own copy of that stylesheet does not reach.
   */
  public showSurface(surface: HTMLElement | undefined, styles?: string, options?: CanvasSurfaceOptions): void {
    const changed = surface !== this.surfaceEl;
    const left = changed && surface === undefined;
    this.surfaceEl = surface;
    this.surfaceStyles = surface ? styles : undefined;
    // A surface is neither zoomable by the bar's tools nor tryable unless it says so.
    this.surfaceShown = surface
      ? {
          zoom: options?.zoom,
          zoomable: options?.zoomable ?? false,
          tryable: options?.tryable ?? false,
          selectionBar: options?.selectionBar ?? true
        }
      : undefined;
    if (this.previewingValue && this.surfaceShown && !this.surfaceShown.tryable) {
      // Nothing to try on this surface: trying ends first, so Back to editing never hides.
      this.previewing = false;
    }
    if (changed) {
      // Another surface starts at its own size, and its viewer is told so: each keeps a factor of its own.
      this.zoomValue = 1;
      if (left) {
        this.zoomChosen = false;
      }
      this.surfaceShown?.zoom?.("fit");
    }
    this.syncSurface();
    if (this.ctrl) {
      this.syncCanvasChrome(this.ctrl);
    }
    // The sheet again: a paper wider than the canvas opens fitted.
    if (left) {
      this.fitIfOverflowing();
    }
  }

  /** The surface on the canvas right now, if a mode put one there. */
  public surface(): HTMLElement | undefined {
    return this.surfaceEl;
  }

  private syncSurface(): void {
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
    const host = this.root.querySelector<HTMLElement>("[data-canvas-surface]");
    if (!page || !host) {
      return;
    }
    const surface = this.surfaceEl;
    if (surface && tryingForm(this.internals)) {
      // The form is tried in the surface's place: the surface stays put, out of sight, to come back as it was.
      host.hidden = true;
      page.toggleAttribute("data-surface", false);
      applyZoom(this.internals);
      return;
    }
    // The surface's styles are the canvas root's to adopt where it can; a <style> beside the surface where it cannot.
    if (surface && adoptRootStyles(this.root, "surface", this.surfaceStyles)) {
      if (surface.parentElement !== host) {
        host.replaceChildren(surface);
      }
      host.hidden = false;
      page.toggleAttribute("data-surface", true);
      applyZoom(this.internals);
      return;
    }
    if (surface) {
      let style = host.querySelector<HTMLStyleElement>("style[data-surface-styles]");
      if (this.surfaceStyles === undefined) {
        style?.remove();
        style = null;
      } else {
        if (!style) {
          style = document.createElement("style");
          style.setAttribute("data-surface-styles", "");
        }
        if (style.textContent !== this.surfaceStyles) {
          style.textContent = this.surfaceStyles;
        }
      }
      if (surface.parentElement !== host || (style && style.parentElement !== host)) {
        host.replaceChildren(...(style ? [style] : []), surface);
      }
      host.hidden = false;
      page.toggleAttribute("data-surface", true);
      applyZoom(this.internals);
      return;
    }
    host.replaceChildren();
    adoptRootStyles(this.root, "surface", undefined);
    host.hidden = true;
    page.toggleAttribute("data-surface", false);
    applyZoom(this.internals);
  }

  /**
   * The hooks last built and what they were built from: the selection, the slots each
   * component declares, the empty slots' hints and the icon set. A change that leaves all four
   * as they were (a commit of a label the canvas already previewed) reuses them, so the preview
   * is not repainted for decoration that did not move.
   */
  private hooksMemo: { key: string; icons: unknown; hooks: ReturnType<typeof buildCanvasHooks> } | undefined;

  /** The page chrome's owner as the last hooks build read it (`canvasRegionOwner`): the name its boxes are drawn with. */
  private regionOwnerNow: CanvasRegionOwner | undefined;

  /** The binding last laid over with a tree's own types, and what it was made from: a new one would mount the form again. */
  private extendedBinding:
    | { base: LiveBinding; components: object | undefined; drawing: ComponentDrawing | undefined; binding: LiveBinding }
    | undefined;

  /**
   * What the canvas's form element draws with: the controller's binding under the builder's
   * scheme (a binding, a registered id, or `undefined` for Datum's), with the component
   * definitions' own types laid over it (`ComponentDefinition.adapter`, `componentDrawing`) and
   * the tree's own types (`canvasComponents`, a designer's) over those. The same object while
   * none of that changes, since the element mounts the form again for a new one.
   */
  private canvasBindingOf(controller: BuilderController): LiveBinding | string | undefined {
    const chosen = controller.canvasBinding();
    const components = controller.canvasComponents();
    const drawing = controller.componentDrawing({ lit, datum: canvasDatumBinding() });
    if (!components && !drawing) {
      return chosen;
    }
    let base: LiveBinding;
    if (chosen === undefined) {
      base = canvasDatumBinding();
    } else if (typeof chosen === "string") {
      base = bindingById(chosen) ?? canvasDatumBinding();
    } else {
      base = chosen;
    }
    const memo = this.extendedBinding;
    if (memo && memo.base === base && memo.components === components && memo.drawing === drawing) {
      return memo.binding;
    }
    const laid = withComponentDrawing(base, drawing);
    const binding = components ? extendBinding(laid, { components }) : laid;
    this.extendedBinding = { base, components, drawing, binding };
    return binding;
  }

  /** The words options: the builder's own locale and catalog when the host set them, else English. */
  private wordsFor(fallbackLocale: string | undefined): BuilderTextOptions {
    const locale = this.words.locale ?? fallbackLocale;
    return {
      ...(locale !== undefined ? { locale } : {}),
      ...(this.words.catalog ? { catalog: this.words.catalog } : {})
    };
  }

  /**
   * The shell is built once, so a change of the builder's words relabels its static controls in
   * place (the dynamic ones, such as the zoom readout and the selection bar, are written again
   * by the next sync) and repaints the preview for the words the chrome draws inside it.
   */
  protected override onWordsChange(): void {
    this.hooksMemo = undefined;
    if (this.rendererEl) {
      this.relabelShell();
    }
    this.paint();
  }

  private relabelShell(): void {
    const set = (
      selector: string,
      labels: { text?: BuilderTextKey; aria?: BuilderTextKey; tip?: BuilderTextKey; title?: BuilderTextKey }
    ): void => {
      for (const element of this.root.querySelectorAll<HTMLElement>(selector)) {
        if (labels.text) {
          element.textContent = this.words.text(labels.text);
        }
        if (labels.aria) {
          element.setAttribute("aria-label", this.words.text(labels.aria));
        }
        if (labels.tip) {
          element.setAttribute("data-tip", this.words.text(labels.tip));
        }
        if (labels.title) {
          element.setAttribute("title", this.words.text(labels.title));
        }
      }
    };
    set("#canvas-keys", { text: "canvas.keys" });
    set("[data-canvas-bar]", { aria: "canvas.bar" });
    set('[data-stepper-go="-1"]', { aria: "canvas.stepPrev", tip: "canvas.stepPrev" });
    set('[data-stepper-go="1"]', { aria: "canvas.stepNext", tip: "canvas.stepNext" });
    set("[data-previewing-note]", { text: "canvas.previewing" });
    set("[data-canvas-devices]", { aria: "canvas.previewWidth" });
    for (const device of DEVICE_WIDTHS) {
      set(`[data-device-width="${device.width}"]`, { aria: device.label, tip: device.label });
    }
    set("[data-canvas-zoom]", { aria: "canvas.zoom" });
    set('[data-canvas-zoom-go="out"]', { aria: "canvas.zoomOut", tip: "canvas.zoomOutTip" });
    set('[data-canvas-zoom-go="in"]', { aria: "canvas.zoomIn", tip: "canvas.zoomInTip" });
    set('[data-canvas-zoom-go="fit"]', { text: "canvas.fit", aria: "canvas.fitLabel", tip: "canvas.fitTip" });
    set('[data-canvas-zoom-go="actual"]', { tip: "canvas.actualTip" });
    set(".canvas-page", { aria: "canvas.page" });
    set("[data-sheet-grip]", { title: "canvas.gripTitle" });
    set("[data-selection-edit]", { aria: "canvas.edit", tip: "canvas.editTip" });
    for (const action of SELECTION_ACTIONS) {
      for (const button of this.root.querySelectorAll<HTMLElement>(`[data-selection-action="${action.id}"]`)) {
        button.setAttribute("aria-label", this.words.text(action.label));
        button.setAttribute("data-tip", this.words.text(action.tip ?? action.label));
      }
    }
    set("[data-try-panel]", { aria: "canvas.tryIt" });
  }

  private buildHooks(controller: BuilderController | undefined = this.ctrl): ReturnType<typeof buildCanvasHooks> {
    const view = controller?.canvasTreeView();
    const selectedId = controller?.selectedComponentId();
    const icons = this.iconSet();
    const declaredSlots = view ? declaredSlotsByComponent(view) : new Map<string, string[]>();
    const emptyHints = view ? slotEmptyHintsByComponent(view) : undefined;
    const rootId = controller?.canvasRootId();
    const firstInSlot = view ? firstInSlots(view) : new Set<string>();
    // A designer's own types draw live leaves (their fix-its answer a click).
    const liveTypes = Object.keys(controller?.canvasComponents() ?? {}).sort();
    // A step's decoration (canvas-hooks.ts): absent on every other canvas, whose key is as it was.
    const tags = controller?.canvasTags();
    const regionOwner = controller?.canvasRegionOwner();
    const partOf = controller?.canvasSelectTargets();
    const parts: unknown[] = [
      selectedId ?? null,
      rootId ?? null,
      [...declaredSlots],
      emptyHints ? [...emptyHints].map(([id, hints]) => [id, [...hints]]) : null,
      this.words.locale ?? null,
      liveTypes,
      [...firstInSlot]
    ];
    // The owner's name is read at each draw, not keyed: a step's title edit redraws its page
    // anyway, and a new hooks object on top of that would draw it twice.
    this.regionOwnerNow = regionOwner;
    if (tags || regionOwner || partOf) {
      parts.push(tags ? [...tags] : null, regionOwner?.id ?? null, partOf ? [...partOf] : null);
    }
    const key = JSON.stringify(parts);
    const memo = this.hooksMemo;
    if (memo && memo.key === key && memo.icons === icons) {
      return memo.hooks;
    }
    const hooks = buildCanvasHooks({
      selectedId,
      rootId,
      declaredSlots,
      ...(emptyHints ? { emptyHints } : {}),
      icons,
      words: this.wordsFor(undefined),
      ...(liveTypes.length > 0 ? { liveTypes: new Set(liveTypes) } : {}),
      ...(tags ? { tags } : {}),
      ...(regionOwner
        ? { regionOwner: { id: regionOwner.id, label: () => this.regionOwnerNow?.label ?? regionOwner.label } }
        : {}),
      ...(partOf ? { partOf } : {}),
      firstInSlot
    });
    this.hooksMemo = { key, icons, hooks };
    return hooks;
  }

  /**
   * The shell is built once, so a new icon set repaints the toolbar's glyph slots in place
   * (the show-hidden toggle's with the state it shows), refreshes the set's CSS here and in the
   * renderer, and repaints the preview for the drag grips it draws.
   */
  protected override onIconsChange(): void {
    if (!this.rendererEl) {
      this.paint();
      return;
    }
    const icons = this.iconSet();
    const style = this.root.querySelector<HTMLStyleElement>("style[data-icon-css]");
    if (style) {
      style.textContent = icons.css ?? "";
    } else {
      adoptRootStyles(this.root, "icons", icons.css);
    }
    this.rendererEl.extraStyles = CANVAS_CHROME_STYLES + CANVAS_HOOK_STYLES + (icons.css ?? "");
    this.paint();
  }

  /** Whether a change of the drawn form is the drag's insertion marker put in, moved or taken out, and nothing else. */
  private movedMarkerOnly(record: MutationRecord): boolean {
    return (
      record.type === "childList" &&
      [...record.addedNodes, ...record.removedNodes].every((node) => node === this.marker)
    );
  }

  /**
   * Watches the renderer element's shadow root: edit-mode inertness and the remote-picture guard.
   * Runs for every renderer element the canvas creates (a no-controller render drops it and a
   * later render builds another), and again if the root was not there yet; the previous watchers go.
   */
  private watchRenderer(): void {
    const root = this.rendererEl?.shadowRoot ?? undefined;
    if (root === this.watchedRoot) {
      return;
    }
    this.inertWatch?.disconnect();
    this.inertWatch = undefined;
    this.remoteImageGuard?.();
    this.remoteImageGuard = undefined;
    this.watchedRoot = root;
    if (!root) {
      return;
    }
    // Edit mode keeps the fields out of the Tab order across every repaint of the preview.
    if (typeof MutationObserver === "function") {
      this.inertWatch = new MutationObserver((records) => {
        if (records.every((record) => this.movedMarkerOnly(record))) {
          // A drag's marker shifts what is under it, and changes nothing else.
          queueSelectionPlace(this.internals);
        } else {
          this.queueEditInertness();
        }
      });
      // `hidden` too: a step the form's own buttons open moves the stepper with it.
      this.inertWatch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    }
    this.queueEditInertness();
    // Pictures (and stylesheet urls) from another origin wait for one confirmation per load of
    // a document. The key is a token made when a document is
    // loaded, never the definition's own id, which its author chooses.
    this.remoteImageGuard = guardRemoteImages(root, {
      documentId: () => this.loadToken,
      words: () => ({ load: this.words.text("canvas.remoteLoad"), confirm: this.words.text("canvas.remoteConfirm") })
    });
  }

  /**
   * The listeners on the renderer element itself. Its own, unlike those on the shadow root: run
   * for every renderer the canvas creates, so a renderer built after a no-controller render has them too.
   */
  private bindRenderer(): void {
    const renderer = this.rendererEl;
    if (!renderer || renderer === this.boundRenderer) {
      return;
    }
    this.boundRenderer = renderer;
    // A previewed button reports intent like any other; on the canvas it does nothing, but for
    // Submit in Try it (a journey's own Submit included), which the stand-in server answers.
    renderer.addEventListener("datum-form-action", (event) => {
      event.stopPropagation();
      const detail = (event as CustomEvent<DatumFormActionDetail>).detail;
      const panel = this.root.querySelector<HTMLElement>("[data-try-panel]");
      if (this.previewingValue && detail.action === "submit" && panel && !panel.hidden) {
        // Pressed before the chunk is in (a click straight after Try it): it runs once it is.
        // Not if the author left Try it meanwhile: a Submit queued on the load dies with the panel.
        void startTry(this.internals).then((tryIt) => {
          const shown = this.root.querySelector<HTMLElement>("[data-try-panel]");
          if (tryIt && this.previewingValue && shown && !shown.hidden) {
            void tryIt.submit();
          }
        });
      }
    });
    // A language switcher the author placed in the form's own chrome previews on
    // the canvas like the rest of it; a pick there is the same choice as the toolbar's locale
    // select, so it goes the same way and the toolbar, inspector and canvas stay in step.
    renderer.addEventListener("datum-locale-applied", (event) => {
      event.stopPropagation();
      const locale = (event as CustomEvent<{ locale: string }>).detail.locale;
      // Not while the form is tried over a designer: the switch is the tried form's own.
      if (locale && !tryingForm(this.internals) && locale !== this.ctrl?.currentLocale()) {
        this.ctrl?.setOptions({ locale });
      }
    });
  }

  private bind(): void {
    this.watchRenderer();
    this.bindRenderer();
    if (this.bound) {
      return;
    }
    this.bound = true;

    // The page scrolled under the selection toolbar: it follows its component (a scroll does not bubble).
    this.root.addEventListener(
      "scroll",
      (event) => {
        if ((event.target as Partial<HTMLElement>).classList?.contains("canvas-page")) {
          queueSelectionPlace(this.internals);
        }
      },
      { capture: true, passive: true }
    );

    this.root.addEventListener("click", (event) => {
      const path = event.composedPath() as HTMLElement[];
      // The click a pan ends on (the same press) moved the sheet; it is not a click on the canvas.
      if (this.panEndedAt >= 0 && event.timeStamp - this.panEndedAt < 400) {
        this.panEndedAt = -1;
        return;
      }
      // The quick add: its card answers its own clicks; a + opens or closes it; any other click puts it away.
      // The path ends at the document and the window, which have no dataset.
      const marks = (el: HTMLElement): DOMStringMap | undefined => (el as Partial<HTMLElement>).dataset;
      if (path.some((el) => marks(el)?.quickAdd !== undefined)) {
        return;
      }
      // The + on a component's bottom edge, or on the first one's top edge.
      const plus = path.find((el) => marks(el)?.dbAddAfter !== undefined || marks(el)?.dbAddBefore !== undefined);
      if (plus) {
        const before = plus.dataset.dbAddBefore;
        toggleQuickAdd(
          this.internals,
          { id: before ?? plus.dataset.dbAddAfter!, before: before !== undefined },
          plus,
          this.iconSet()
        );
        return;
      }
      // Any other click puts the card away; Add after, which opened it, toggles it below.
      if (quickAddOpen(this.internals) && !path.some((el) => marks(el)?.selectionAction === "add")) {
        closeQuickAdd(this.internals, false);
      }
      // A narrow canvas folds the width and zoom buttons behind one; a click
      // anywhere else puts them away again.
      const more = this.root.querySelector<HTMLElement>("[data-canvas-more]");
      if (path.some((el) => marks(el)?.canvasMore !== undefined)) {
        toggleCanvasMore(this.internals, more?.getAttribute("aria-expanded") !== "true");
        return;
      }
      if (more?.getAttribute("aria-expanded") === "true") {
        // A click outside the card puts it away; a mode's action run from it too, focus back on the button.
        const action = path.some((el) => marks(el)?.canvasActions !== undefined);
        if (action || !path.some((el) => marks(el)?.canvasMorePop !== undefined)) {
          toggleCanvasMore(this.internals, false, action);
        }
      }
      // The canvas bar and the selection bar.
      const device = path.find((el) => marks(el)?.deviceWidth !== undefined);
      if (device) {
        const width = Number(device.dataset.deviceWidth);
        this.ctrl?.setPreviewWidth(this.ctrl.previewWidth() === width ? undefined : width);
        return;
      }
      if (path.some((el) => marks(el)?.tryPanel !== undefined)) {
        onTryClick(this.internals, path);
        return;
      }
      const zoomGo = path.find((el) => marks(el)?.canvasZoomGo !== undefined);
      if (zoomGo) {
        const go = zoomGo.dataset.canvasZoomGo;
        let zoom: number | "fit" = 1;
        if (go === "in") {
          zoom = this.zoomValue * CANVAS_ZOOM_STEP;
        } else if (go === "out") {
          zoom = this.zoomValue / CANVAS_ZOOM_STEP;
        } else if (go === "fit") {
          zoom = "fit";
        }
        this.zoomTo(zoom);
        return;
      }
      const stepperGo = path.find((el) => marks(el)?.stepperGo !== undefined);
      if (stepperGo) {
        goStep(this.internals, Number(stepperGo.dataset.stepperGo));
        return;
      }
      const action = path.find((el) => marks(el)?.selectionAction !== undefined);
      if (action) {
        runSelectionAction(this.internals, action.dataset.selectionAction!, action);
        return;
      }
      // A phone's Edit: the inspector's sheet, on the selection.
      if (path.some((el) => marks(el)?.selectionEdit !== undefined)) {
        this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
        return;
      }
      if (path.some((el) => marks(el)?.confirmCancel !== undefined)) {
        closeDeleteConfirm(this.internals);
        return;
      }
      const confirmDelete = path.find((el) => marks(el)?.confirmDelete !== undefined);
      if (confirmDelete) {
        const id = confirmDelete.dataset.confirmDelete!;
        const cascade = removesReferences(confirmDelete.closest("dialog"));
        closeDeleteConfirm(this.internals);
        const controller = this.ctrl;
        // Through the unsaved-edits guard, with the references when ticked as one
        // step. A draft of the component going (the selection deleted from its own bar) goes
        // with it, unasked; only a draft of something that stays holds the removal. The
        // inspector's guard first when it edits on another controller.
        this.guarded(() => {
          controller?.requestRemoveComponents([id], cascade ? { removeReferences: true } : {});
        });
        return;
      }
      // The Move to... dialog.
      if (path.some((el) => marks(el)?.moveCancel !== undefined)) {
        this.mover?.closeDialog();
        return;
      }
      if (path.some((el) => marks(el)?.moveConfirm !== undefined)) {
        this.mover?.confirmDialog();
        return;
      }
      if (
        path.some(
          (el) => marks(el)?.selectionBar !== undefined || marks(el)?.canvasBar !== undefined || el.tagName === "DIALOG"
        )
      ) {
        return;
      }
      // Preview: the form is the person's, clicks are theirs; nothing is selected.
      if (this.previewingValue) {
        if (path.some((el) => el.tagName === "A")) {
          event.preventDefault();
        }
        return;
      }

      // The click a sheet-edge drag ends on is part of the resize, not a canvas click — it
      // must not clear the selection.
      if (path.some((el) => marks(el)?.sheetGrip !== undefined)) {
        return;
      }
      // A mode's surface (a PDF's pages) selects for itself on pointer events; the
      // click that follows a drag on it is not a click on empty canvas, and must not put down
      // the area that drag just drew.
      if (path.some((el) => marks(el)?.canvasSurface !== undefined)) {
        return;
      }
      // A journey step's heading, counter or buttons (the hooks' box around those regions,
      // whatever binding drew them): the step is selected, never the button pressed.
      const region = path.find((el) => marks(el)?.dbRegionOwner !== undefined);
      if (region) {
        event.preventDefault();
        const owner = region.dataset.dbRegionOwner!;
        if (this.hasAttribute("data-phone") && owner === this.ctrl?.selectedComponentId()) {
          this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
          return;
        }
        // A press on the page's buttons says so first, so the inspector the selection brings up is
        // drawn open on their words: the actions region (the canvas's own mark, whatever binding
        // drew it), or a region holding a journey button (a binding that puts Back in the header).
        const buttons =
          region.dataset.dbRegion === "page-actions" ||
          region.querySelector("[data-journey-continue], [data-journey-back]") !== null;
        const pressed = this.ctrl?.canvasRegionOwner();
        // A row of a Check answers step's list is in the heading's region: which row says what the step's Wording opens on.
        const row = buttons ? undefined : pressedReviewRow(region, path, event as MouseEvent);
        // Through the inspector's guard when it edits on another controller: Keep editing opens nothing.
        selectAway(this.internals, owner, () => pressed?.onPress?.(buttons ? "buttons" : "heading", row));
        return;
      }

      // A container's own control — a tab, a step indicator entry, Continue or Back
      // — does what it does on the canvas: it shows that tab or step (the renderer has already
      // switched it), which is how an author reaches the drop zones of one not showing. Never a
      // selection. A field's controls are in its leaf (inert, or a designer's live face) and are
      // not the container's; nor is the canvas's own chrome (a grip, "No options yet").
      const containerControl = path.find(
        (el) =>
          (el as Partial<HTMLElement>).matches?.("button, a[href], summary, [role='tab']") === true &&
          el.closest(".db-node") !== null &&
          el.closest(".db-leaf, .db-handle") === null &&
          marks(el)?.noOptions === undefined
      );
      if (containerControl) {
        return;
      }

      // A previewed link must not navigate the host page; clicking it falls through to
      // select its component instead — the anchor analogue of swallowing
      // `datum-form-action` below.
      if (path.some((el) => el.tagName === "A")) {
        event.preventDefault();
      }

      // In edit anywhere on a field selects it, its own controls included: a field
      // is one click target, and Try it is where the author exercises their rules. The CSS
      // keeps the pointer off the controls; a click that reaches one anyway (a script's, a
      // label's forwarded click) does not tick, open or submit it.
      const control = event.composedPath()[0] as Partial<HTMLElement> | undefined;
      if (control?.closest?.(".db-node") && control.matches?.(EDIT_INERT_CONTROLS)) {
        event.preventDefault();
      }
      /*
       * The nearest component box, walking out from the click. Clicking inside a container
       * still selects the container: its own box is on the path, since a container's children
       * render inside it.
       *
       * A click that lands on none — the form's own background, the canvas around the sheet —
       * puts everything down: the selection, and with it the inspector, and the open side
       * panel (canvas-background, which the shell answers). Unsaved edits are asked about
       * first, the root's too, since the panel going away may be the Form panel.
       */
      // A choice field's "No options yet": its options editor, on it.
      const noOptions = path.find((el) => marks(el)?.noOptions !== undefined);
      if (noOptions) {
        editOptionsOf(this.internals, noOptions.dataset.noOptions!);
        return;
      }
      const node = path.find((el) => (el as Partial<HTMLElement>).classList?.contains("db-node"));
      if (node) {
        // A part of another's box (a field inside a placed form container) has no box of its
        // own, so the box found is the one around it; an id drawn as a part is still read as the
        // box it is part of.
        const drawnId = node.dataset.componentId;
        const id = drawnId !== undefined ? (this.ctrl?.canvasSelectTargets()?.get(drawnId) ?? drawnId) : undefined;
        // A phone: a tap on the component already selected opens its settings.
        if (this.hasAttribute("data-phone") && id !== undefined && id === this.ctrl?.selectedComponentId()) {
          this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
          return;
        }
        // Asks first when the selection has unsaved edits — the prompt shows in the
        // properties panel, where Apply and Discard live; so does the inspector's guard when it
        // edits on another controller.
        selectAway(this.internals, id);
        return;
      }
      const controller = this.ctrl;
      if (!controller) {
        return;
      }
      controller.requestLeave(() => {
        controller.select(undefined);
        this.dispatchEvent(new CustomEvent("canvas-background", { bubbles: true, composed: true }));
      });
    });

    bindGestures(this.internals);

    bindDragDrop(this.internals);

    this.root.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      // The keyboard move mode has every key while it is on.
      if (this.mover?.active) {
        this.mover.key(keyEvent);
        return;
      }
      const historyStep = historyKeyStep(keyEvent);
      // In a field of the form being tried, undo is the field's own, never the builder's.
      if (historyStep && this.previewingValue && this.rendererEl && keyEvent.composedPath().includes(this.rendererEl)) {
        keyEvent.stopPropagation();
        return;
      }
      // A modal dialog over the canvas (the Delete prompt, Move to...) keeps Undo away from the
      // form under it, as Languages does: the dialog asks about the form as it stands. The quick
      // add's card too: undo in its filter is the filter's own.
      if (historyStep && (keyEvent.target as Partial<HTMLElement> | null)?.closest?.("dialog, [data-quick-add]")) {
        return;
      }
      if (historyStep) {
        keyEvent.preventDefault();
        this.stepHistory(historyStep);
        return;
      }
      // Escape puts the folded width buttons away, focus back on the button that opened them.
      if (
        keyEvent.key === "Escape" &&
        this.root.querySelector("[data-canvas-more]")?.getAttribute("aria-expanded") === "true"
      ) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        toggleCanvasMore(this.internals, false, true);
        return;
      }
      // The selection bar is one Tab stop, its arrows roved by rovingToolbar; Escape goes back to the canvas.
      const inBar = (keyEvent.composedPath() as Partial<HTMLElement>[]).some(
        (el) => el.dataset?.selectionBar !== undefined
      );
      if (inBar && keyEvent.key === "Escape") {
        this.root.querySelector<HTMLElement>(".canvas-page")?.focus();
        return;
      }
      // The canvas's own keys, on the canvas itself, in edit mode.
      // The canvas's Tab stop is its scrolling page, so Page Up, Page Down and Space scroll it.
      const onCanvas = (keyEvent.composedPath()[0] as Partial<HTMLElement> | undefined)?.classList?.contains(
        "canvas-page"
      );
      if (!onCanvas || this.previewingValue) {
        return;
      }
      const key = keyEvent.key;
      // Zoom, as on the journey map: + and - step, 0 fits the whole form.
      if (!keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey && ["+", "=", "-", "_", "0"].includes(key)) {
        keyEvent.preventDefault();
        let zoom: number | "fit";
        if (key === "0") {
          zoom = "fit";
        } else if (key === "-" || key === "_") {
          zoom = this.zoomValue / CANVAS_ZOOM_STEP;
        } else {
          zoom = this.zoomValue * CANVAS_ZOOM_STEP;
        }
        this.zoomTo(zoom);
        return;
      }
      // Shift with an arrow moves the sheet, as a drag on empty canvas does; 0 (Fit) centres it again.
      if (keyEvent.shiftKey && !keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey && key.startsWith("Arrow")) {
        keyEvent.preventDefault();
        const step = (axis: "x" | "y", sign: number) =>
          axis === "x"
            ? this.panTo(this.panX + sign * PAN_STEP, this.panY)
            : this.panTo(this.panX, this.panY + sign * PAN_STEP);
        if (key === "ArrowLeft" || key === "ArrowRight") {
          step("x", key === "ArrowRight" ? 1 : -1);
        } else if (key === "ArrowUp" || key === "ArrowDown") {
          step("y", key === "ArrowDown" ? 1 : -1);
        }
        return;
      }
      if (keyEvent.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
        keyEvent.preventDefault();
        runSelectionAction(this.internals, key === "ArrowUp" ? "up" : "down");
      } else if (key === "ArrowDown" || key === "ArrowUp") {
        keyEvent.preventDefault();
        stepSelection(this.internals, key === "ArrowDown" ? "next" : "previous");
      } else if (key === "ArrowRight" || key === "ArrowLeft") {
        // Into a container's first component, or out to the container; the
        // inline direction flips them in a right-to-left page.
        keyEvent.preventDefault();
        const rtl = getComputedStyle(this).direction === "rtl";
        stepSelection(this.internals, (key === "ArrowRight") !== rtl ? "in" : "out");
      } else if (key === "Home" || key === "End") {
        keyEvent.preventDefault();
        stepSelection(this.internals, key === "Home" ? "first" : "last");
      } else if ((key === "m" || key === "M") && !keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey) {
        // Move mode: the arrows choose any place it may go, Enter moves it there.
        keyEvent.preventDefault();
        this.guarded(() => withMover(this.internals, (mover) => mover.start()));
      } else if ((key === "a" || key === "A") && !keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey) {
        // The quick add card, after the selection: the keyboard's way to the + under it.
        keyEvent.preventDefault();
        this.openAddAfter();
      } else if (key === "Delete" || key === "Backspace") {
        keyEvent.preventDefault();
        runSelectionAction(this.internals, "delete");
      } else if (key === "Escape") {
        selectAway(this.internals, undefined);
      } else if (key === "Enter" && this.ctrl?.selectedComponentId() !== undefined) {
        keyEvent.preventDefault();
        this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
      }
    });
    this.root.addEventListener(
      "cancel",
      (event) => {
        // Escape in the delete prompt: the browser closes the dialog; the canvas takes focus back.
        if ((event.target as Partial<HTMLElement> | null)?.dataset?.deletePrompt !== undefined) {
          event.preventDefault();
          closeDeleteConfirm(this.internals);
        }
        // Escape in the Move to... dialog: nothing moves, the canvas takes focus back.
        if ((event.target as Partial<HTMLElement> | null)?.dataset?.movePrompt !== undefined) {
          event.preventDefault();
          this.mover?.closeDialog();
        }
      },
      true
    );
    // The Move to... dialog's selects: another place lists its positions; a position turns Move on or off.
    this.root.addEventListener("change", (event) => this.mover?.changed(event.target as HTMLElement | null));
  }
}
