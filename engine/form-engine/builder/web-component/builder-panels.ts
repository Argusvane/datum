import { BuilderController, type BuilderChangeEvent, type BuilderChangeReason, type BuilderComponentType, type CanvasRegionOwner } from "../controller/builder-controller.js";
import type { CanvasMoveHost } from "../drag-drop/move-ui.js";
import type { BuilderMode, BuilderTrySession, CanvasSurfaceOptions } from "./builder-modes.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { BuilderWords, type BuilderTextCatalog, type BuilderTextKey, type BuilderTextOptions } from "../logic/builder-texts.js";
import { SEAMLESS_FRAME_ID, readFormChromeConfiguration, resolveFrame, type FormChromeConfiguration } from "../../core/schema/form-chrome.js";
import { canDefineCustomElements } from "../../render/web-component/custom-element-base.js";
import { writeDragPayload } from "../drag-drop/html5-drag-drop.js";
import { defineDatumLocaleSelectElement } from "../../render/web-component/locale-select-element.js";
import { adoptRootStyles, rootStyleMarkup, setRootStyles } from "../../render/web-component/root-styles.js";
import {
  DATUM_FORM_RENDERER_TAG,
  DatumFormRendererElement,
  defineDatumFormRendererElement,
  isCaretControl,
  type DatumFormActionDetail,
  type RenderHostRuntime
} from "../../render/web-component/form-renderer-element.js";
import { extendBinding, type LiveBinding } from "../../render/live/contract.js";
import type { PrintTheme } from "../../render/print/theme.js";
import { withComponentDrawing, type ComponentDrawing } from "../../plugins/component-adapters.js";
import { lit } from "../../render/live/lit.js";
import { bindingById } from "../../render/live/binding-registry.js";
import { createDatumBinding } from "../../render/live/datum/options.js";
import { buildCanvasHooks, CANVAS_HOOK_STYLES } from "./canvas-hooks.js";
import { BuilderPreviewRuntime } from "../preview/builder-preview-runtime.js";
import type { NestedTreeNodeView } from "../tree-editor/nested-tree-view.js";
// A type only: a value import from under form-tests/ would put the Tests chunk in the entry.
import type { CanvasScenarioShowing, TestsAssertSnapshot, TestsCanvasRecording, TestsRecordListener, TestsShowingGivens } from "../form-tests/tests-model.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { BuilderDrawingSource } from "../property-editor/inspector-model.js";
import { formulaSignatures } from "../formula/feel-functions.js";
import { BUILDER_DRAG_MIME_TYPE } from "../drag-drop/html5-drag-drop.js";
import { FormEventType } from "../../core/events/event-types.js";
import type {
  BuilderTrySubmitDetail,
  TryCheckOutcome,
  TryItController,
  TryItPdfSource,
  TryItServerChecksSource,
  TryShowingGiven,
  TrySubmitOutcome
} from "./try-it-types.js";
import {
  builderTokens,
  paletteGroupsHtml,
  declaredSlotsByComponent,
  slotEmptyHintsByComponent,
  dropZoneOnPath,
  markDropZones,
  placeMarker,
  slotPlaces,
  zoneInsertion,
  deleteConfirmHtml,
  esc,
  TOOLBAR_STYLES,
  CANVAS_PANEL_STYLES,
  CANVAS_CHROME_STYLES
} from "./builder-shared.js";
import { isStarterSubmitButton } from "./starter-submit.js";
import { rovingToolbar } from "./toolbar-roving.js";
import { kernelJsonAnswers } from "../../core/state/submittable-fold.js";
import { buildValuePaths } from "../../core/tree/data-scope.js";
import { guardRemoteImages, isRemoteContentConfirmed, newRemoteLoadToken, remoteImageCreationScope } from "./remote-images.js";
import { showBuilderModal } from "./modal-place.js";
import {
  describeDelete,
  removesReferences,
  DATUM_BUILDER_TOOLBAR_TAG,
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  DATUM_BUILDER_FORM_PANEL_TAG,
  type FormulaFunctionsSource
} from "./panels/panel-shared.js";
import { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panels/panel-element.js";
import { DatumBuilderPropertiesElement } from "./panels/inspector-element.js";
import { DatumBuilderFormPanelElement } from "./panels/form-panel-element.js";

export {
  describeUnsavedChanges,
  DATUM_BUILDER_TOOLBAR_TAG,
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  DATUM_BUILDER_FORM_PANEL_TAG
} from "./panels/panel-shared.js";
export type { BuilderOpenPanelDetail, FormulaFunctionsSource } from "./panels/panel-shared.js";
export { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panels/panel-element.js";
export { DatumBuilderPropertiesElement } from "./panels/inspector-element.js";
export type { InspectorSubject, FormPanelModeSettings } from "./panels/inspector-element.js";
export { DatumBuilderFormPanelElement } from "./panels/form-panel-element.js";

/**
 * The id of the row of a Check answers step's list a press on the step's heading region landed
 * on (`render/live/journey-review.ts` ids each row `<step>__review-<value path>`): the drawn row
 * in the press's path, else, since the region's drawing is inert and an inert element is never a
 * click's target, the smallest row whose box holds the point. `undefined` for a press elsewhere.
 */
function pressedReviewRow(region: HTMLElement, path: readonly HTMLElement[], event: MouseEvent): string | undefined {
  const isRow = (id: unknown): id is string => typeof id === "string" && id.includes("__review-") && !id.endsWith("__error");
  const inPath = path.find((el) => isRow(el?.id));
  if (inPath) {
    return inPath.id;
  }
  let best: { id: string; area: number } | undefined;
  for (const el of region.querySelectorAll<HTMLElement>('[id*="__review-"]')) {
    if (!isRow(el.id)) {
      continue;
    }
    const box = el.getBoundingClientRect();
    if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom && box.width * box.height > 0) {
      const area = box.width * box.height;
      if (best === undefined || area < best.area) {
        best = { id: el.id, area };
      }
    }
  }
  return best?.id;
}

/** The calendar day of `date` where the author sits, as `YYYY-MM-DD` (the day Try it lends a preview that has none). */
function authorCalendarDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Value path -> the data source id its component's options come from (`configuration.data.sourceId`),
 * for every component naming one: where a scenario's `given options for <path>` lands on the
 * canvas, as the test runner finds it.
 */
function showingSourceIds(root: ComponentNode): Map<string, string> {
  const paths = buildValuePaths(root);
  const sources = new Map<string, string>();
  const visit = (node: ComponentNode): void => {
    const data = (node.configuration as { data?: { sourceId?: unknown } } | undefined)?.data;
    const sourceId = data !== null && typeof data === "object" ? data.sourceId : undefined;
    const path = paths.get(node.id);
    if (typeof sourceId === "string" && sourceId !== "" && path !== undefined) {
      sources.set(path, sourceId);
    }
    for (const children of Object.values(node.children ?? {})) {
      for (const child of children ?? []) {
        visit(child);
      }
    }
  };
  visit(root);
  return sources;
}

export type { BuilderTrySubmitDetail } from "./try-it-types.js";

/**
 * The Try it chunk: the panel's markup and checks and the logic behind it, fetched the
 * first time the author tries the form. A rejected load is forgotten (the `retryingLoad` rule of
 * the journey designer), never kept with `??=`, so Try again asks the network again.
 */
type TryItModule = typeof import("./try-it.js");

let tryItLoad: Promise<TryItModule> | undefined;

function loadTryIt(): Promise<TryItModule> {
  if (!tryItLoad) {
    const next = import("./try-it.js");
    next.catch(() => {
      if (tryItLoad === next) {
        tryItLoad = undefined;
      }
    });
    tryItLoad = next;
  }
  return tryItLoad;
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
  .panel--canvas[data-try-shown] .canvas-page { --page-end: calc(var(--db-try-w) + 2 * var(--db-gap, 12px)); padding-right: var(--page-end); }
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

// --- Toolbar ---------------------------------------------------------------

/**
 * The palette's keyboard. The component list is one Tab stop with the arrow keys
 * moving inside it (a roving tabindex), so a keyboard author reaches the canvas in a few Tabs
 * instead of walking every component button; a "Skip to canvas" button, the first stop, jumps
 * straight there. It is drawn only while it has focus; its label is the core key `components.skip`.
 */
const PALETTE_NAV_STYLES = `
  .panel-head--bare { flex-wrap: wrap; }
  .palette-skip {
    position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .palette-skip:focus {
    position: static; inline-size: auto; block-size: auto; margin: 0; padding: var(--db-space-1) var(--db-space-2);
    overflow: visible; clip: auto; flex: 0 0 100%; text-align: start;
    border-radius: var(--db-radius-sm); background: var(--db-accent-soft); color: var(--db-accent-text);
    font: inherit; font-size: var(--db-text-sm); font-weight: 500;
  }
`;

/** What the roving list can stand on: a component button, or a group heading reachable by the arrows only. */
const PALETTE_STOP = ".palette-list [data-palette-type], .palette-list summary";

/** A stable name for a palette control, so focus and the roving stop survive a repaint of the markup. */
function paletteKeyOf(element: Element | null | undefined): string | undefined {
  if (!element) {
    return undefined;
  }
  const type = element.getAttribute("data-palette-type");
  if (type !== null) {
    return `item:${type}`;
  }
  if (element.matches(".palette-list summary")) {
    return `group:${(element.parentElement as HTMLElement | null)?.dataset.paletteGroup ?? ""}`;
  }
  if (element.hasAttribute("data-palette-skip")) {
    return "skip";
  }
  return element.hasAttribute("data-palette-filter") ? "filter" : undefined;
}

export class DatumBuilderToolbarElement extends BuilderPanelElement {
  private bound = false;
  /** The one list stop that is in the Tab order (see {@link applyRoving}); a key from {@link paletteKeyOf}. */
  private rovingKey: string | undefined;
  /** Palette groups the author closed, by label, so a repaint does not reopen them. */
  private collapsedGroups = new Set<string>();
  /** Live text of the palette's filter box; entries not matching it are left out. */
  private paletteFilter = "";
  /** The builder's words (the text catalog) for the panel's head and filter. */
  private readonly words = new BuilderWords();

  /** The builder's own language for its words, not the form's. */
  public set textLocale(value: string | undefined) {
    if (this.words.locale !== value) {
      this.words.locale = value;
      this.paint();
    }
  }

  /** A host's translations of the builder's words, by key; absent keys fall back to English. */
  public set textCatalog(value: BuilderTextCatalog | undefined) {
    if (this.words.catalog !== value) {
      this.words.catalog = value;
      this.paint();
    }
  }

  private wordsFor(fallbackLocale: string | undefined): BuilderTextOptions {
    const locale = this.words.locale ?? fallbackLocale;
    return {
      ...(locale !== undefined ? { locale } : {}),
      ...(this.words.catalog ? { catalog: this.words.catalog } : {})
    };
  }

  /**
   * The palette listing under the current filter. A filter match is by visible label or by
   * component type, and while a filter is active every group renders open — a match hidden
   * under a closed heading would read as no match at all (the author's own open/closed
   * memory is untouched and comes back when the box clears).
   */
  private paletteListHtml(): string {
    const types = this.ctrl?.offeredTypes() ?? [];
    this.paintedTypes = types;
    const filter = this.paletteFilter.trim().toLowerCase();
    const visible = filter
      ? types.filter(
          (entry) =>
            String(entry.label ?? entry.type).toLowerCase().includes(filter) ||
            entry.type.toLowerCase().includes(filter)
        )
      : types;
    const listing = paletteGroupsHtml(visible, filter ? new Set<string>() : this.collapsedGroups, this.iconSet(), this.wordsFor(undefined));
    return listing.trim() === "" ? `<p class="empty">${esc(this.words.text("toolbar.noMatch"))}</p>` : listing;
  }

  /**
   * The catalogue lists what can be *added* to the form. Nothing an author edits, selects or
   * previews changes it, so those changes are dropped here rather than rebuilding a list of
   * every registered component — which a docked palette otherwise did on every keystroke.
   */
  protected override onControllerChange(reason: BuilderChangeReason): void {
    if (reason === "preview" && this.ctrl !== undefined && this.ctrl.offeredTypes() !== this.paintedTypes) {
      // Another list of types (the Journeys Step view hides some, `BuilderComponentType.hidden`): a palette
      // listing what it no longer offers must say so, though nothing was edited.
      this.paint();
      return;
    }
    if (reason === "edit" || reason === "select" || reason === "preview") {
      return;
    }
    this.paint();
  }

  /** The list of types the palette was last drawn from: a change of list is what a preview change is read for. */
  private paintedTypes: readonly BuilderComponentType[] | undefined;

  /** The palette draws nothing about the selection. */
  protected override onSelectionChange(): void {}

  /**
   * The list stops the arrow keys visit, in reading order: every component button in an open
   * group, and every group heading (the only keyboard way to open a closed group). Items inside
   * a closed group are not stops, since the browser does not draw them.
   */
  private rovingStops(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>(PALETTE_STOP)].filter(
      (stop) => stop.tagName === "SUMMARY" || stop.closest("details:not([open])") === null
    );
  }

  /**
   * One list stop is in the Tab order and the rest are not (a roving tabindex): the one last
   * visited, else the first component button. The state is a key kept on the panel, not the
   * markup, so it survives a repaint, a filter that removes and restores rows, and a group
   * opening or closing. Group headings are never Tab stops unless one is the stop being rested on.
   */
  private applyRoving(): void {
    const stops = this.rovingStops();
    const all = this.root.querySelectorAll<HTMLElement>(PALETTE_STOP);
    const current = stops.find((stop) => paletteKeyOf(stop) === this.rovingKey) ?? stops.find((stop) => stop.tagName !== "SUMMARY") ?? stops[0];
    for (const stop of all) {
      stop.setAttribute("tabindex", stop === current ? "0" : "-1");
    }
  }

  /** Moves focus to the canvas, the palette's "Skip to canvas". */
  private skipToCanvas(): void {
    const scope = this.getRootNode() as ParentNode;
    (scope.querySelector?.(DATUM_BUILDER_CANVAS_TAG) as DatumBuilderCanvasElement | null | undefined)?.focusCanvasRegion();
  }

  protected render(): void {
    // No heading and no undo/redo: the panel is a palette and nothing else. Undo/redo are
    // form-wide actions that belong on the builder's own bar, not tucked into one panel's
    // header, and the heading only repeated what a column of component buttons already says.
    // Nor a collapse control: the shell's activity strip opens and closes the panel.
    const markup = `
      ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${TOOLBAR_STYLES}${PANEL_TITLE_STYLES}${PALETTE_NAV_STYLES}${this.iconCss()}`)}
      <div class="panel card-stack">
        <div class="card is-pinned panel-head panel-head--bare">
          <h2 class="panel-title panel-title--hidden">${esc(this.words.text("components.title"))}</h2>
          <button type="button" class="palette-skip" data-palette-skip>${esc(this.words.text("components.skip"))}</button>
          <input class="palette-filter" type="search" data-palette-filter
            placeholder="${esc(this.words.text("components.filter.placeholder"))}" aria-label="${esc(this.words.text("components.filter.label"))}"
            value="${esc(this.paletteFilter)}" />
        </div>
        <div class="card palette-list">${this.paletteListHtml()}</div>
      </div>`;
    // A rewrite of the markup drops the focused control with it: note which it was, put it back.
    const focused = paletteKeyOf(this.root.activeElement);
    if (!this.writeMarkup(markup)) {
      // The catalogue does not depend on what is being typed into a field; most of the
      // changes that reach a docked palette leave it drawing exactly this.
      return;
    }
    this.bind();
    this.applyRoving();
    if (focused !== undefined) {
      [...this.root.querySelectorAll<HTMLElement>("[data-palette-skip], [data-palette-filter], " + PALETTE_STOP)]
        .find((control) => paletteKeyOf(control) === focused)
        ?.focus();
    }
  }

  private bind(): void {
    if (this.bound) {
      return;
    }
    this.bound = true;
    // The list is one Tab stop: the arrow keys, Home and End walk its component buttons and group
    // headings (a heading's own Enter and Space open and close it; a button's add). At either end
    // the walk wraps, since Tab is what leaves the list. Typing a letter to jump is not offered.
    this.root.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const stop = (event.target as Element).closest?.<HTMLElement>(PALETTE_STOP);
      if (!stop || (event as KeyboardEvent).altKey || (event as KeyboardEvent).ctrlKey || (event as KeyboardEvent).metaKey) {
        return;
      }
      const stops = this.rovingStops();
      const at = stops.indexOf(stop);
      const to =
        key === "ArrowDown" ? (at + 1) % stops.length
        : key === "ArrowUp" ? (at - 1 + stops.length) % stops.length
        : key === "Home" ? 0
        : key === "End" ? stops.length - 1
        : undefined;
      if (to === undefined || at < 0) {
        return;
      }
      event.preventDefault();
      stops[to]!.focus();
    });
    // Landing on a stop, by key, click or Shift+Tab from further on, is where the list rests next.
    this.root.addEventListener("focusin", (event) => {
      const stop = (event.target as Element).closest?.<HTMLElement>(PALETTE_STOP);
      if (stop) {
        this.rovingKey = paletteKeyOf(stop);
        this.applyRoving();
      }
    });
    // `<details>` folds itself; only the memory of which groups are closed is ours. `toggle`
    // does not bubble, so listen on the capture phase (as the properties panel does).
    this.root.addEventListener(
      "toggle",
      (event) => {
        const target = event.target as HTMLDetailsElement;
        const group = target.dataset?.paletteGroup;
        if (group === undefined) {
          return;
        }
        if (target.open) {
          this.collapsedGroups.delete(group);
        } else {
          this.collapsedGroups.add(group);
        }
        // The buttons inside a group that closed are no longer stops, and they are again when it opens.
        this.applyRoving();
      },
      true
    );
    this.root.addEventListener("click", (event) => {
      // Palette items now carry an icon, so the click can land on a child element. Every
      // lookup here resolves through `closest` rather than trusting `event.target` directly.
      const target = event.target as Element;
      if (target.closest?.("[data-palette-skip]")) {
        this.skipToCanvas();
        return;
      }
      const addType = target.closest?.<HTMLElement>("[data-add-type]")?.dataset.addType;
      if (addType && this.ctrl) {
        // After the selection, in its slot when that takes the type; else at the end.
        const selected = this.ctrl.selectedComponentId();
        this.ctrl.requestAddAfter(addType, selected !== undefined && selected !== this.ctrl.rootId() ? selected : undefined);
      }
    });
    // Typing repaints only the listing, never the whole panel, so the box keeps its focus
    // and caret through every keystroke.
    this.root.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      if (target?.dataset?.paletteFilter === undefined) {
        return;
      }
      this.paletteFilter = target.value;
      const list = this.root.querySelector(".palette-list");
      if (list) {
        list.innerHTML = this.paletteListHtml();
        this.applyRoving();
      }
    });
    this.root.addEventListener("dragstart", (event) => {
      const dragEvent = event as DragEvent;
      const dt = dragEvent.dataTransfer;
      const item = (dragEvent.target as Element).closest?.<HTMLElement>("[data-palette-type]");
      const type = item?.dataset.paletteType;
      if (!dt || !type || !this.ctrl) {
        return;
      }
      writeDragPayload(dt, this.ctrl.dragPayloadForType(type));
      // Drag the whole palette row, so the cursor carries something recognisable.
      if (typeof dt.setDragImage === "function") {
        dt.setDragImage(item as Element, 12, 12);
      }
    });
  }
}

// --- Canvas -------------------------------------------------------------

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

/** The canvas's components in reading order (depth first, slot by slot), the root left out: what the arrow keys walk. */
function readingOrder(view: NestedTreeNodeView): NestedTreeNodeView[] {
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

/** The device widths the canvas bar offers: desktop, tablet, phone. */
const DEVICE_WIDTHS: ReadonlyArray<{ id: "desktop" | "tablet" | "phone"; label: BuilderTextKey; width: number; glyph: string }> = [
  { id: "desktop", label: "canvas.device.desktop", width: 1280, glyph: "M3 5h18v11H3zM8 20h8M12 16v4" },
  { id: "tablet", label: "canvas.device.tablet", width: 768, glyph: "M6 3h12v18H6zM11 18h2" },
  { id: "phone", label: "canvas.device.phone", width: 390, glyph: "M8 3h8v18H8zM11 18h2" }
];

const strokeIcon = (path: string): string =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;

/**
 * Writes `text` as the whole of `element`'s content, only when it is not that already. Writing
 * `textContent` replaces the text node even with the same words, which marks the canvas's bar for
 * layout; the inspector reads its scroll offset in the same commit, so an unchanged readout would
 * force a layout of the whole builder there (about 10 ms at 200 fields).
 */
function writeText(element: Element, text: string): void {
  if (element.textContent !== text || element.children.length > 0) {
    element.textContent = text;
  }
}

/** The selection bar's actions, in its order. */
/**
 * The canvas's zoom (the journey map's steps): a step multiplies or divides by 1.25,
 * between a quarter and twice the size. Fit shows the whole sheet in the page, never above 100%.
 */
const CANVAS_ZOOM_STEP = 1.25;
const CANVAS_ZOOM_MIN = 0.25;
const CANVAS_ZOOM_MAX = 2;
/** The most a surface that zooms itself (the PDF's pages) is zoomed by the bar: its viewer holds the same. */
const SURFACE_ZOOM_MAX = 8;
/** How far a press moves before it is a pan, not a click; how much of the sheet a pan keeps in view; one Shift+arrow step. */
const PAN_SLOP = 4;
const PAN_KEEP = 96;
const PAN_STEP = 48;

interface PanRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * The Move to... dialog and the keyboard move mode: a lazy chunk, loaded on the first
 * Move to... or `M`. A rejected load is forgotten, as `loadTryIt`'s is, so the next press asks again.
 */
type MoveUiModule = typeof import("../drag-drop/move-ui.js");
type CanvasMoveType = InstanceType<MoveUiModule["CanvasMove"]>;

let moveUiLoad: Promise<MoveUiModule> | undefined;

let canvasDatum: LiveBinding | undefined;

/** One Datum binding for every canvas on the page: the base a tree's own types are laid over when the canvas draws with Datum's. */
function canvasDatumBinding(): LiveBinding {
  return (canvasDatum ??= createDatumBinding());
}

function loadMoveUi(): Promise<MoveUiModule> {
  if (!moveUiLoad) {
    const next = import("../drag-drop/move-ui.js");
    next.catch(() => {
      if (moveUiLoad === next) {
        moveUiLoad = undefined;
      }
    });
    moveUiLoad = next;
  }
  return moveUiLoad;
}

const SELECTION_ACTIONS: ReadonlyArray<{ id: "up" | "down" | "move" | "duplicate" | "logic" | "delete"; label: BuilderTextKey; tip?: BuilderTextKey; glyph: string }> = [
  { id: "up", label: "common.moveUp", glyph: "M12 19V5M6 11l6-6 6 6" },
  { id: "down", label: "common.moveDown", glyph: "M12 5v14M6 13l6 6 6-6" },
  // Anywhere it may go; the dialog's and the move mode's words are the chunk's.
  { id: "move", label: "canvas.action.move", tip: "canvas.action.moveTip", glyph: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" },
  { id: "duplicate", label: "canvas.action.duplicate", glyph: "M9 9h11v11H9zM5 15H4V4h11v1" },
  { id: "logic", label: "canvas.action.logic", glyph: "M6 3v6a3 3 0 003 3h6a3 3 0 013 3v6M6 21v-2M18 3v2" },
  { id: "delete", label: "common.delete", glyph: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" }
];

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
  private surfaceShown: { zoom?: ((to: number | "fit") => void) | undefined; zoomable: boolean; tryable: boolean; selectionBar: boolean } | undefined;
  /** The active mode's worded actions in the bar (see {@link setModeActions}), and the mode's name for their folded card. */
  private modeActionsValue: HTMLElement[] = [];
  private modeActionsLabel: string | undefined;
  private modeActionsObserver: MutationObserver | undefined;
  /** Puts the selection bar's and the canvas bar's one Tab stop right at once (see {@link rovingToolbar}). */
  private syncSelectionTools: (() => void) | undefined;
  private syncCanvasTools: (() => void) | undefined;
  /** True once the author chose a zoom for this tree; a fixed sheet's auto-fit then stays out of the way. */
  private zoomChosen = false;
  /** The fixed sheet width last seen, so a different one (another PDF layout) lets the auto-fit act again. */
  private appliedFixedWidth: number | undefined;
  private fitObserver: ResizeObserver | undefined;
  private fitObserved: Element | undefined;
  /**
   * Measures the sheet and the room it has: the sheet at its own size, the page's content box.
   * A seam: jsdom has no layout, so a test replaces it with fixed numbers.
   */
  public measureFit: () => { sheetWidth: number; sheetHeight: number; roomWidth: number; roomHeight: number } = () => this.measureLayout();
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
  private sheetDrag: { edge: "left" | "right"; startX: number; startW: number; lastW?: number } | undefined;
  /**
   * Where the author has moved the sheet from its centred place, in screen pixels (a drag on
   * empty canvas, a middle-button drag, Shift with an arrow key), and the drag in flight. A
   * translate on the sheet, apart from the page's scroll, so the centring and the zoom keep
   * working as they did: Fit puts the sheet back, as does another mode's tree.
   */
  private panX = 0;
  private panY = 0;
  private panDrag: { pointerId: number; startX: number; startY: number; originX: number; originY: number; moved: boolean; range: PanRange | undefined } | undefined;
  /** The click that ends a pan is part of it: it must not clear the selection. */
  private panEndedAt = -1;
  /** The preview width most recently applied to the sheet, so a mere re-render (selection,
   * typing) never touches the author's scroll position — only a width *change* re-centers. */
  private appliedSheetWidth: number | undefined;
  /** The selection the preview was last asked to show, so only a *change* of selection opens
   * the tab or step it sits on — see {@link render}. */
  private revealedSelectionId: string | undefined;
  /** The controller whose tree the sheet last drew, so a move to another's is drawn in one go — see {@link render}. */
  private paintedController: BuilderController | undefined;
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
  /** The plugin formula functions the host wired; see {@link formulaFunctions}. */
  private formulaFunctionsValue: FormulaFunctionsSource | undefined;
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
  private pdfConfigurationValue: (() => PdfConfiguration | undefined) | undefined;
  /** The host chrome last handed to the renderer, so an unchanged one is not handed again (every assignment repaints). */
  private appliedChrome: FormChromeConfiguration | undefined;
  /** The sheet's zoom: 1 is the form at its own size. The canvas's for the session, never the definition's. */
  private zoomValue = 1;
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
    adapterOf: (id) => this.rendererEl?.live?.adapterOf(id),
    capabilitiesOf: (type) => this.rendererEl?.capabilitiesOf(type),
    bindingLabel: () => {
      const given = this.rendererEl?.binding;
      const resolved = typeof given === "string" ? bindingById(given) : (given ?? canvasDatumBinding());
      return resolved?.label ?? (typeof given === "string" ? given : "Datum");
    }
  };
  /** What the inspector last read of the selection's drawing, so a draw that moved nothing wakes nothing. */
  private drawingSignal: string | undefined;
  /** The Move to... dialog and the keyboard move mode, once their chunk is in. */
  private mover: CanvasMoveType | undefined;
  /**
   * What the Delete prompt on the page names, as it was put up: the controller and what
   * describeDelete said then. The prompt is static markup, so a change under it is checked
   * against this (see {@link syncDeleteConfirm}).
   */
  private deleteConfirmFor: { controller: BuilderController; componentId: string; described: string } | undefined;

  constructor() {
    super();
    defineDatumFormRendererElement();
  }

  public override set controller(controller: BuilderController | undefined) {
    super.controller = controller;
    // Another controller's tree under the prompt (a mode switch): it named a component of the old one.
    this.syncDeleteConfirm();
  }

  public override get controller(): BuilderController | undefined {
    return super.controller;
  }

  protected override onControllerChange(reason: BuilderChangeReason, event?: BuilderChangeEvent): void {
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
    this.syncDeleteConfirm(reason === "init");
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
  private scrollToAdded(componentId: string): void {
    const token = (this.addScroll = {});
    let ticks = 0;
    const step = (): void => {
      if (this.addScroll !== token) {
        return;
      }
      const box = [...(this.previewRoot()?.querySelectorAll<HTMLElement>(".db-node[data-component-id]") ?? [])].find((node) => node.dataset.componentId === componentId);
      if (box) {
        box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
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
    this.remoteImageGuard?.();
    this.remoteImageGuard = undefined;
    this.watchedRoot = undefined;
    this.endPan();
    // A mode's session goes with the canvas: its answers kept, its runtime disposed.
    this.endTrySession();
  }

  /** How far the sheet is moved from its centred place, in screen pixels. */
  public get pan(): { x: number; y: number } {
    return { x: this.panX, y: this.panY };
  }

  /** Moves the sheet to an offset from its centred place, in screen pixels; `(0, 0)` centres it again. */
  public panTo(x: number, y: number): void {
    const range = this.panRange();
    this.panX = range ? Math.min(range.maxX, Math.max(range.minX, x)) : x;
    this.panY = range ? Math.min(range.maxY, Math.max(range.minY, y)) : y;
    this.applyPan();
  }

  /**
   * How far the sheet may move: always some of it left in the page, so it can never be lost
   * off an edge. `undefined` where nothing is measured (no layout yet), when any offset goes.
   */
  private panRange(): PanRange | undefined {
    const surface = this.root?.querySelector<HTMLElement>(".canvas-surface");
    const page = this.root?.querySelector<HTMLElement>(".canvas-page");
    if (!surface || !page) {
      return undefined;
    }
    const sheet = surface.getBoundingClientRect();
    const room = page.getBoundingClientRect();
    if (sheet.width === 0 || room.width === 0) {
      return undefined;
    }
    // The sheet's place with no offset, then how far each way keeps PAN_KEEP pixels of it in view.
    const left = sheet.left - this.panX;
    const right = sheet.right - this.panX;
    const top = sheet.top - this.panY;
    const bottom = sheet.bottom - this.panY;
    const keep = Math.min(PAN_KEEP, sheet.width / 2, sheet.height / 2);
    return {
      minX: Math.min(0, room.left + keep - right),
      maxX: Math.max(0, room.right - keep - left),
      minY: Math.min(0, room.top + keep - bottom),
      maxY: Math.max(0, room.bottom - keep - top)
    };
  }

  /** The offset on the sheet: a translate the zoom would scale, so given in the sheet's own pixels. */
  private applyPan(): void {
    const surface = this.root?.querySelector<HTMLElement>(".canvas-surface");
    if (surface) {
      surface.style.translate = this.panX === 0 && this.panY === 0 ? "" : `${this.panX / this.zoomValue}px ${this.panY / this.zoomValue}px`;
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
      this.root.querySelector<HTMLElement>(".canvas-page")?.setAttribute("data-panning", "");
    }
    const range = drag.range;
    this.panX = range ? Math.min(range.maxX, Math.max(range.minX, drag.originX + dx)) : drag.originX + dx;
    this.panY = range ? Math.min(range.maxY, Math.max(range.minY, drag.originY + dy)) : drag.originY + dy;
    this.applyPan();
  };

  private readonly onPanEnd = (event: PointerEvent): void => {
    if (this.panDrag && event.pointerId === this.panDrag.pointerId) {
      if (this.panDrag.moved) {
        this.panEndedAt = event.timeStamp;
      }
      this.endPan();
    }
  };

  private endPan(): void {
    window.removeEventListener("pointermove", this.onPanMove);
    window.removeEventListener("pointerup", this.onPanEnd);
    window.removeEventListener("pointercancel", this.onPanEnd);
    this.panDrag = undefined;
    this.root?.querySelector<HTMLElement>(".canvas-page")?.removeAttribute("data-panning");
  }

  /**
   * Live resize while a sheet edge is being dragged. The sheet is centered, so pulling one
   * edge outward widens it on both sides — the width moves by twice the pointer's travel.
   * Styles are written directly here and the result committed to the controller only on
   * release, so the preview is not rebuilt on every mousemove.
   */
  private readonly onSheetDrag = (event: MouseEvent): void => {
    const drag = this.sheetDrag;
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    if (!drag || !surface) {
      return;
    }
    // The pointer travels in screen pixels; the sheet's width is in its own, which the zoom scales.
    const travel = (event.clientX - drag.startX) / this.zoomValue;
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
    this.appliedSheetWidth = next;
    this.syncSheetRoom(surface);
    this.centerSheetScroll();
    // The bar's readout follows the drag live, before the width is committed on release.
    this.dispatchEvent(
      new CustomEvent<{ width: number }>("canvas-sheet-resize", { detail: { width: next }, bubbles: true, composed: true })
    );
  };

  /** Scrolls the page so the sheet sits centered — an over-wide one shows both overflows evenly. */
  /**
   * Opens or puts away the tools a narrow canvas folds behind one button: opening takes focus to
   * the first of them (the bar is one Tab stop, so the card is reached from its button).
   */
  private toggleCanvasMore(open: boolean, focusToggle = false): void {
    const more = this.root.querySelector<HTMLElement>("[data-canvas-more]");
    const bar = this.root.querySelector<HTMLElement>("[data-canvas-bar]");
    more?.setAttribute("aria-expanded", String(open));
    bar?.toggleAttribute("data-more-open", open);
    if (open) {
      [...this.root.querySelectorAll<HTMLButtonElement>("[data-canvas-more-pop] button")].find((tool) => !tool.disabled && !tool.closest("[hidden]"))?.focus();
    }
    if (focusToggle) {
      more?.focus();
    }
    // A card put away from outside holds the bar's stop on a tool no longer drawn: the stop comes back to the bar.
    this.syncCanvasTools?.();
  }

  /**
   * The active mode's worded actions in the bar, from the shell: the primary one
   * (`data-builder-primary`, Preview PDF) an accent pill before Try it, the others worded tools
   * before the zoom, which a narrow canvas folds behind its one button. The elements are the
   * mode's own, moved here, never copied; `modeLabel` names the folded card.
   */
  public setModeActions(controls: readonly HTMLElement[], modeLabel?: string): void {
    for (const old of this.modeActionsValue) {
      if (!controls.includes(old) && old.getRootNode() === this.root) {
        old.remove();
      }
    }
    this.modeActionsValue = [...controls];
    this.modeActionsLabel = modeLabel;
    // A mode shows and hides its actions as its document allows: the fold's button and the bar follow.
    this.modeActionsObserver?.disconnect();
    if (controls.length > 0 && typeof MutationObserver === "function") {
      this.modeActionsObserver ??= new MutationObserver(() => this.applyZoom());
      for (const control of controls) {
        this.modeActionsObserver.observe(control, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    this.placeModeActions();
  }

  private placeModeActions(): void {
    const tools = this.root.querySelector<HTMLElement>("[data-canvas-actions]");
    const tryIt = this.root.querySelector<HTMLElement>("[data-try-it]");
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
    this.applyZoom();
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
    // Every call here is the author's (the bar, the keys, a pinch, the phone drawer): it ends the
    // auto-fit, a Fit included, so a resize does not undo what was asked for.
    if (value === "fit-width") {
      this.zoomWith("fit", true, true);
      return;
    }
    this.zoomWith(value, false, true);
  }

  /** The sheet and the page's room as they are drawn: the one place the canvas measures. */
  private measureLayout(): { sheetWidth: number; sheetHeight: number; roomWidth: number; roomHeight: number } {
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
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

  /**
   * A fixed sheet wider than the canvas is zoomed to fit its width, on first show and after each
   * resize, until the author chooses a zoom. A zoom the auto-fit set comes off again
   * when the room allows. A surface (the PDF's pages, the journey map) fits itself.
   */
  public fitIfOverflowing(): void {
    if (this.zoomChosen || this.shownSurface()) {
      return;
    }
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    if (!surface?.hasAttribute("data-sheet-fixed")) {
      return;
    }
    const target = this.fitFactor(true);
    // Unchanged is left alone: a padding change (a selection) or Try it opening must not
    // scroll the page back to the top.
    if (target !== undefined && target !== this.zoomValue) {
      this.zoomWith("fit", true, false);
    }
  }

  /** The zoom that fits the sheet (its width, or the whole page) in the room, as {@link zoomWith} settles it; undefined unmeasured. */
  private fitFactor(widthOnly: boolean): number | undefined {
    const { sheetWidth, sheetHeight, roomWidth, roomHeight } = this.measureFit();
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
    return this.shownSurface()?.zoom ? SURFACE_ZOOM_MAX : CANVAS_ZOOM_MAX;
  }

  /** Observes the page so a resize fits a fixed sheet again; jsdom has no ResizeObserver. */
  private observeFit(): void {
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const page = this.root.querySelector(".canvas-page") ?? undefined;
    if (page === this.fitObserved) {
      return;
    }
    this.fitObserver ??= new ResizeObserver(() => this.fitIfOverflowing());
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
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
    if (chosen) {
      this.zoomChosen = true;
    }
    let next = value === "fit" ? 1 : value;
    // A whole-page Fit shows the form where it belongs: centred, from the top. A width fit
    // (the auto-fit, the drawer's) leaves the page where the author scrolled it.
    if (value === "fit" && !widthOnly) {
      this.panX = 0;
      this.panY = 0;
    }
    if (value === "fit" && surface && page && !this.shownSurface()?.zoom) {
      next = this.fitFactor(widthOnly) ?? 1;
    }
    next = this.settleZoom(next);
    const changed = next !== this.zoomValue;
    this.zoomValue = next;
    this.applyZoom();
    // A surface that zooms itself (the PDF's pages) is told; the readout above stays the canvas's.
    this.shownSurface()?.zoom?.(value === "fit" ? "fit" : next);
    if (value === "fit" && !widthOnly && page) {
      page.scrollTop = 0;
    }
    this.centerSheetScroll();
    if (changed) {
      const said = next >= this.zoomMax() ? "canvas.zoomMax" : next <= CANVAS_ZOOM_MIN ? "canvas.zoomMin" : "canvas.zoomSaid";
      this.announce(this.words.text(said, { percent: Math.round(next * 100) }));
    }
  }

  /**
   * Makes the Try it controller once the chunk is in: the first Try it loads it, a
   * failed load is reported in the panel with Try again. Resolves to `undefined` when the load failed.
   */
  private startTry(): Promise<TryItController | undefined> {
    if (this.tryIt) {
      return Promise.resolve(this.tryIt);
    }
    if (!this.tryLoading) {
      const loading: Promise<TryItController | undefined> = loadTryIt().then(
        (module) => {
          if (this.tryLoading === loading) {
            this.tryLoading = undefined;
          }
          this.tryLoadFailed = false;
          try {
            this.tryIt ??= module.createTryIt({
              canvas: this,
              root: () => this.root,
              // The canvas's own, whose locale the bar and the chrome's switcher drive.
              controller: () => this.ctrl,
              preview: () => this.preview,
              builderMode: () => this.tryingForm()?.mode,
              workspace: () => this.tryingForm()?.workspace ?? "form",
              session: () => this.trySession,
              words: () => this.words,
              pdfMode: () => this.tryPdfModeValue?.(),
              renderer: () => this.rendererEl,
              trySettings: () => this.trySettingsSource(),
              serverChecks: () => this.serverChecksValue,
              pdf: () => this.tryPdfValue,
              mode: () => this.tryMode,
              showing: () => this.showingValue,
              stopShowing: () => this.endShowing(),
              showingUnapplied: () => this.showingGivens?.unapplied,
              recording: () => this.recordingListener,
              stopRecording: () => this.endRecording(),
              setMode: (mode) => {
                this.tryMode = mode;
                if (this.ctrl) {
                  this.syncCanvasChrome(this.ctrl);
                }
              }
            });
            this.tryCss = module.TRY_PANEL_STYLES;
            this.renderTryPanel();
            if (this.tryRetried) {
              this.tryRetried = false;
              this.focusTryPanel();
            }
            return this.tryIt;
          } catch (cause) {
            this.tryIt = undefined;
            return this.tryLoadFailedWith(loading, cause);
          }
        },
        (cause: unknown) => this.tryLoadFailedWith(loading, cause)
      );
      this.tryLoading = loading;
    }
    return this.tryLoading;
  }

  /** The Try it chunk did not load (or could not be made): the panel says so with Try again, and the host hears it. */
  private tryLoadFailedWith(loading: Promise<TryItController | undefined>, cause: unknown): undefined {
    if (this.tryLoading === loading) {
      this.tryLoading = undefined;
    }
    this.tryLoadFailed = true;
    this.renderTryPanel();
    this.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.words.text("canvas.tryLoadFailed"), cause } }));
    return undefined;
  }

  /** The results sheet's grabber in step with the shell: its height and words ride on attributes of this element. */
  private syncTryGrab(panel: HTMLElement): void {
    const grab = panel.querySelector<HTMLElement>("[data-try-grab]");
    if (!grab) {
      return;
    }
    const tall = this.hasAttribute("data-results-tall");
    grab.setAttribute("aria-expanded", String(tall));
    const label = this.getAttribute(tall ? "data-grab-label-tall" : "data-grab-label");
    if (label) {
      grab.setAttribute("aria-label", label);
    }
  }

  /** The chunk's styles, appended to the shadow root once (the canvas's own sheet carries only the panel's place). */
  private ensureTryStyles(): void {
    if (this.tryCss !== undefined) {
      setRootStyles(this.root, "try", this.tryCss);
    }
  }

  /** After Try again, focus follows the panel: the sheet's title on a phone, else the first control. */
  private focusTryPanel(): void {
    const panel = this.root.querySelector<HTMLElement>("[data-try-panel]");
    if (!panel || panel.hidden) {
      return;
    }
    const target = this.hasAttribute("data-phone")
      ? panel.querySelector<HTMLElement>("[data-try-sheet-title]")
      : panel.querySelector<HTMLElement>("[data-try-mode], [data-try-print]");
    target?.focus();
  }

  /**
   * Draws the Try it panel: the chunk's cards once it is in; until then a note ("Starting Try
   * it…", the journey map's shape), or after a failed load the failure with Try again.
   */
  private renderTryPanel(): void {
    const panel = this.root?.querySelector<HTMLElement>("[data-try-panel]");
    if (!panel || panel.hidden) {
      return;
    }
    if (this.tryIt) {
      this.ensureTryStyles();
      this.tryIt.render();
      return;
    }
    // A phone's Results sheet has its head (title, close) from the first draw, as the chunk draws it.
    const head = `<div class="try-sheet-head"><h2 class="try-sheet-title" tabindex="-1" data-try-sheet-title>${esc(this.words.text("canvas.tryIt"))}</h2><button type="button" class="try-grab" data-try-grab aria-expanded="false" aria-label="${esc(this.words.text("shell.sheet.grab"))}"></button><button type="button" class="try-close" data-try-close aria-label="${esc(this.words.text("canvas.tryClose"))}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>`;
    if (this.tryLoadFailed) {
      panel.innerHTML = `${head}<div class="try-load" data-try-load="failed" role="alert"><p class="try-load-text">${esc(this.words.text("canvas.tryLoadFailed"))}</p><button type="button" class="btn" data-try-load-retry>${esc(this.words.text("canvas.tryAgain"))}</button></div>`;
      this.syncTryGrab(panel);
      return;
    }
    if (!panel.querySelector("[data-try-load=\"loading\"]")) {
      panel.innerHTML = `${head}<p class="try-load" data-try-load="loading" role="status" tabindex="-1">${esc(this.words.text("canvas.tryStarting"))}</p>`;
      this.syncTryGrab(panel);
    }
    void this.startTry();
  }

  /** The controller whose Submitting in Try it settings apply: the form's, else the canvas's own. */
  private trySettingsSource(): BuilderController | undefined {
    return this.trySettingsControllerValue ?? this.ctrl;
  }

  private onTryClick(path: HTMLElement[]): void {
    if (path.some((el) => el?.dataset?.tryLoadRetry !== undefined)) {
      this.tryLoadFailed = false;
      this.tryRetried = true;
      this.renderTryPanel();
      this.root.querySelector<HTMLElement>('[data-try-load="loading"]')?.focus();
      return;
    }
    this.tryIt?.click(path);
  }

  /** Says a change in the canvas's live region (the zoom's level, where the selection landed). */
  private announce(text: string): void {
    const region = this.root.querySelector<HTMLElement>("[data-canvas-announce]");
    if (region) {
      region.textContent = text;
    }
  }

  /**
   * The sheet's width as drawn, on the page for the room it keeps beside an open drawer
   * (CANVAS_PANEL_STYLES): the applied width or the default, a fixed sheet's padding and border
   * around it, times the zoom. Nothing is measured.
   */
  private syncSheetRoom(surface: HTMLElement): void {
    const width = this.appliedSheetWidth ? `${this.appliedSheetWidth}px` : "var(--db-sheet-w, 860px)";
    const frame = surface.hasAttribute("data-sheet-fixed") ? " + 2 * var(--db-space-6) + 2 * var(--db-border-w)" : "";
    surface.parentElement?.style.setProperty("--page-sheet", `calc((${width}${frame}) * ${this.zoomValue})`);
  }

  /** The zoom on the sheet and the bar: the level's readout, and the ends' buttons off. */
  private applyZoom(): void {
    const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
    if (surface) {
      surface.style.zoom = this.zoomValue === 1 ? "" : String(this.zoomValue);
      this.syncSheetRoom(surface);
    }
    this.applyPan();
    // A mode's own surface in the sheet's place may have nothing here to zoom (the journey map has its own).
    const group = this.root.querySelector<HTMLElement>("[data-canvas-zoom]");
    if (group) {
      const shown = this.shownSurface();
      group.hidden = shown !== undefined && !shown.zoomable;
    }
    // The narrow bar's folded tools button has nothing to open when no group and no worded action of the mode shows; named for what it holds.
    const more = this.root.querySelector<HTMLElement>("[data-canvas-more]");
    const devicesGroup = this.root.querySelector<HTMLElement>("[data-canvas-devices]");
    const folded = this.modeActionsValue.filter((control) => !control.hasAttribute("data-builder-primary") && !control.hidden);
    if (more && group && devicesGroup) {
      more.hidden = group.hidden && devicesGroup.hidden && folded.length === 0;
      const label =
        this.modeActionsLabel !== undefined && folded.length > 0 ? this.words.text("shell.doc.moreTools", { mode: this.modeActionsLabel }) : this.words.text("canvas.widthZoom");
      more.setAttribute("aria-label", label);
      more.setAttribute("data-tip", label);
    }
    this.syncCanvasBarShown();
    const percent = `${Math.round(this.zoomValue * 100)}%`;
    const level = this.root.querySelector<HTMLElement>("[data-canvas-zoom-level]");
    if (level) {
      writeText(level, percent);
      level.setAttribute("aria-label", this.words.text("canvas.zoomBack", { percent }));
    }
    const out = this.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="out"]');
    const into = this.root.querySelector<HTMLButtonElement>('[data-canvas-zoom-go="in"]');
    if (out) {
      out.disabled = this.zoomValue <= CANVAS_ZOOM_MIN;
    }
    if (into) {
      into.disabled = this.zoomValue >= this.zoomMax();
    }
  }

  private centerSheetScroll(): void {
    const page = this.root.querySelector<HTMLElement>(".canvas-page");
    if (page) {
      page.scrollLeft = Math.max(0, (page.scrollWidth - page.clientWidth) / 2);
    }
  }

  private readonly onSheetDragEnd = (): void => {
    const drag = this.sheetDrag;
    this.sheetDrag = undefined;
    window.removeEventListener("mousemove", this.onSheetDrag);
    window.removeEventListener("mouseup", this.onSheetDragEnd);
    // Committed only if the pointer actually moved: a stray mousedown on the grip must not
    // freeze the sheet at whatever width it happened to have. The width goes to the controller
    // whose tree the sheet draws: the tried form's while it is tried over a mode's tree.
    if (drag?.lastW !== undefined) {
      this.sheetController()?.setPreviewWidth(drag.lastW);
    }
  };

  private ensureMarker(): HTMLElement {
    if (!this.marker || !this.marker.isConnected) {
      this.marker = document.createElement("div");
      this.marker.className = "db-marker";
    }
    return this.marker;
  }

  private clearDropIndicator(): void {
    this.marker?.remove();
    this.activeZone?.removeAttribute("data-db-drag-over");
    this.activeZone = undefined;
    this.dragPlaces = undefined;
    this.dropTarget = undefined;
  }

  /**
   * The shadow root the previewed form lives in. The canvas mounts a real
   * `<datum-form-renderer>`, so the rendered fields sit one boundary deeper than the panel's
   * own root — this is the supported way in for a host that needs to inspect or measure them.
   */
  public previewRoot(): ShadowRoot | undefined {
    return this.rendererEl?.shadowRoot ?? undefined;
  }

  /** The design-time runtime backing the preview, once the canvas has a controller. */
  public previewRuntime(): BuilderPreviewRuntime | undefined {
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
      this.endRecording();
      this.tryIt?.clearSubmit();
      // Back to editing ends a test's step on show, the panel told once.
      this.endShowing();
    }
    this.dispatchEvent(new CustomEvent<{ previewing: boolean }>("canvas-preview-change", { detail: { previewing: value }, bubbles: true, composed: true }));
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
      this.renderTryPanel();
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
    const session = this.trySession;
    if (session && this.rendererEl && this.tryingForm() && this.rendererEl.runtime !== session.runtime) {
      this.rendererEl.runtime = session.runtime;
    }
    if (session) {
      this.watchSession(session);
    }
    // A recording follows the runtime tried (a journey's arriving over the preview), whether or not the panel is on show.
    if (this.recordingListener) {
      this.tryIt?.recordingChanged();
    }
    this.renderTryPanel();
  }

  /**
   * Clear answers from outside the Try panel (the PDF preview dialog's Clear): the
   * panel's own when its chunk is in, else the shared store emptied and a session started over.
   */
  public clearTriedAnswers(): void {
    if (this.tryIt) {
      this.tryIt.clearAnswers();
      return;
    }
    this.endRecording();
    this.preview?.clearValues();
    this.trySession?.restart();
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
    const tryIt = await this.agentTryIt("check");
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
    const tryIt = await this.agentTryIt("Submit");
    return tryIt.submitForAgent();
  }

  /**
   * The Try it controller for an agent's check or Submit: never with the `try-it` feature off (the
   * host left the chunk out), and only while the Try panel is on show once the chunk is
   * in, the rule the person's Submit queued on the load follows (`datum-form-action`): the person
   * may press Back to editing while it comes, and nothing then runs against the editing canvas.
   *
   * @internal
   */
  private async agentTryIt(what: "check" | "Submit"): Promise<TryItController> {
    if (!this.canvasFeaturesValue.tryIt) {
      throw new Error("Try it is off on this builder.");
    }
    const tryIt = await this.startTry();
    if (!tryIt) {
      throw new Error("The Try it panel could not be loaded.");
    }
    const panel = this.root?.querySelector<HTMLElement>("[data-try-panel]");
    if (!this.previewingValue || !panel || panel.hidden) {
      throw new Error(`Try it is not on, or ended before the ${what} ran.`);
    }
    return tryIt;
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
    return field.closest<HTMLElement>("[data-value-path]")?.dataset.valuePath ?? field.closest<HTMLElement>("[data-component-id]")?.dataset.componentId;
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
    if (!this.canvasFeaturesValue.tryIt) {
      return "off";
    }
    if (this.tryIt) {
      return "ready";
    }
    if (this.tryLoading) {
      return "loading";
    }
    return this.tryLoadFailed ? "failed" : "ready";
  }

  // --- Show me ----------------------------------------------------------

  /** The test's step on show, handed by the Tests panel; see {@link showScenario}. */
  private showingValue: CanvasScenarioShowing | undefined;
  /** The tree the showing was set on: an edit replaces it, and the state shown is then not what the test saw. */
  private showingRoot: ComponentNode | undefined;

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
    if (showing === undefined) {
      this.showingValue = undefined;
      this.showingRoot = undefined;
      this.restoreShowingGivens();
      this.tryIt?.showingChanged();
      return;
    }
    // Held before Try it starts, so the shell's canvas-preview-change handler can read why it starts.
    this.showingValue = showing;
    this.showingRoot = undefined;
    if (!this.previewingValue) {
      this.previewing = true;
    }
    if (this.showingValue !== showing) {
      // Ended while Try it started (a listener of canvas-preview-change stopped it): nothing to show.
      return;
    }
    // Clear answers' own seam, so the checks, the last submit and a session go as they do there.
    this.clearTriedAnswers();
    // The scenario's givens the canvas has a seam for, for as long as it is shown.
    this.applyShowingGivens(showing.givens);
    const preview = this.preview;
    if (preview) {
      // A mode's session (a journey) runs the form its own way: the answers go where it reads them.
      const target = this.trySession?.runtime ?? preview;
      this.seedShowingRows(target, showing.rows);
      const settable = this.showingKeys(target.formRoot());
      for (const [key, value] of Object.entries(showing.values)) {
        if (!settable(key)) {
          continue;
        }
        try {
          target.setValue(key, value);
        } catch {
          // A key the path grammar refuses is nothing the canvas can show.
        }
      }
      this.showingRoot = preview.formRoot();
      // The journeys canvas goes to the page the step is on; the Form canvas names it in the bar.
      const pageId = (showing as CanvasScenarioShowing & { pageId?: unknown }).pageId;
      const page = typeof pageId === "string" && pageId !== "" ? pageId : showing.page;
      if (page !== undefined && this.trySession?.showPage) {
        try {
          this.trySession.showPage(page);
        } catch (error) {
          console.warn("datum-builder: the journey could not go to the page shown.", error);
        }
      }
    }
    this.tryIt?.answersChanged();
    this.tryRefresh();
    // The bar follows even where the panel is not on show (renderTryPanel draws nothing then).
    this.tryIt?.showingChanged();
  }

  /**
   * Gives each collection as many rows as the scenario had at the step, before the answers go in:
   * a row added with nothing typed has no key in the values, and would not be drawn otherwise
   *. Rows past the count (the form's starting rows) are left; a collection the preview
   * cannot add to (no Add, at its maximum, not a collection here) keeps what it has.
   */
  private seedShowingRows(preview: BuilderPreviewRuntime | BuilderTrySession["runtime"], rows: Record<string, number> | undefined): void {
    const add = (preview as { addRow?: (path: string) => number }).addRow;
    const remove = (preview as { removeRow?: (path: string, index: number) => void }).removeRow;
    if (rows === undefined || typeof add !== "function") {
      return;
    }
    for (const [path, count] of Object.entries(rows)) {
      for (let guard = 0; guard < count; guard += 1) {
        let index: number;
        try {
          index = add.call(preview, path);
        } catch {
          break;
        }
        if (index + 1 > count) {
          // The starting rows were already enough: the one just added goes again.
          try {
            remove?.call(preview, path, index);
          } catch {
            /* nothing more to undo */
          }
          break;
        }
        if (index + 1 === count) {
          break;
        }
      }
    }
  }

  /**
   * Which of a replay's keys the canvas sets: those whose last segment names a component of the
   * tree, by id or data key, and not a calculation's (the rules work its value out
   * from the others, and a value written to it would count as a typed answer). The runtime's own
   * "@" keys are a journey's, not answers.
   */
  private showingKeys(root: ComponentNode): (key: string) => boolean {
    const known = new Map<string, boolean>();
    const visit = (node: ComponentNode): void => {
      const calculated = node.rules?.value !== undefined;
      known.set(node.id, calculated);
      const dataKey = (node.configuration as { dataKey?: unknown } | undefined)?.dataKey;
      if (typeof dataKey === "string" && dataKey !== "") {
        known.set(dataKey, calculated);
      }
      for (const children of Object.values(node.children ?? {})) {
        for (const child of children) {
          visit(child);
        }
      }
    };
    visit(root);
    return (key) => {
      if (key.startsWith("@")) {
        return false;
      }
      const leaf = key.slice(key.lastIndexOf(".") + 1).replace(/\[\d+\]$/, "");
      return known.get(leaf) === false;
    };
  }

  /** Ends the showing and tells the panel once; a re-entrant `showScenario(undefined)` from its `onStop` finds nothing left to end. */
  private endShowing(): void {
    const showing = this.showingValue;
    if (!showing) {
      return;
    }
    this.showingValue = undefined;
    this.showingRoot = undefined;
    this.restoreShowingGivens();
    this.tryIt?.showingChanged();
    try {
      showing.onStop();
    } catch (error) {
      // The panel's to fix; the canvas's paint must not stop for it.
      console.warn("datum-builder: the Tests panel's onStop failed.", error);
    }
  }

  /**
   * After the preview took the tree a paint draws: an edit of the form ends the showing,
   * a tree swapped in whole (Try it over a designer's tree) is where the showing now sits.
   */
  private followShowingRoot(otherTree: boolean): void {
    const preview = this.preview;
    if (!this.showingValue || !preview) {
      return;
    }
    const root = preview.formRoot();
    if (this.showingRoot === undefined || otherTree) {
      this.showingRoot = root;
      return;
    }
    if (root !== this.showingRoot) {
      // Inside a paint: the givens go back once it is done, since putting a list back paints again.
      this.givensLater = true;
      try {
        this.endShowing();
      } finally {
        this.givensLater = false;
      }
    }
  }

  /**
   * Gives the runtimes drawn the host values of Try it's Settings: the canvas's preview, and a
   * mode's session runtime when it takes them (`FormRuntime.setHostContext`; one that does not is
   * left as it is). Each only when its own values differ, so a paint that moved nothing computes
   * nothing again.
   */
  private applyTryHostContext(preview: BuilderPreviewRuntime): void {
    // A showing's own `given host` stands in for Try it's values while it is shown.
    const context = this.showingGivens?.hostContext ?? this.trySettingsSource()?.tryHostContext();
    preview.setHostContext(context);
    const runtime = this.trySession?.runtime as { setHostContext?(context: Record<string, unknown> | undefined): void; hostContext?(): Record<string, unknown> | undefined } | undefined;
    if (runtime?.setHostContext && JSON.stringify(runtime.hostContext?.() ?? null) !== JSON.stringify(context ?? null)) {
      runtime.setHostContext(context);
    }
  }

  /** Set while a paint ends a showing, so {@link restoreShowingGivens} waits for the paint to finish. */
  private givensLater = false;

  /**
   * The givens of the showing on the canvas, as applied: what put them there is undone in
   * reverse when the showing goes, and what the canvas has no seam for is named in the bar.
   */
  private showingGivens: { key: string; unapplied: TryShowingGiven[]; locale?: string | undefined; hostContext?: Record<string, unknown> | undefined; restores: Array<() => void> } | undefined;

  /**
   * Applies a showing's givens where the canvas has a seam: `given options
   * for` as the controller's simulated list for the field's data source, `given locale` as the
   * preview's language, `given today` as the preview's day, `given host` as the host values the
   * rules read (the preview's and a mode's session runtime's, in place of Try it's Settings'
   * while it is shown); each put back when the showing goes. A day or a language has no seam in a
   * mode's session, which runs its own runtime (named in the bar). A step of the same scenario
   * keeps them as applied.
   */
  private applyShowingGivens(givens: TestsShowingGivens | undefined): void {
    const key = JSON.stringify(givens ?? null);
    if (this.showingGivens?.key === key) {
      return;
    }
    this.restoreShowingGivens();
    if (givens === undefined) {
      return;
    }
    const applied: NonNullable<typeof this.showingGivens> = { key, unapplied: [], restores: [] };
    // Held first: a list's change paints at once, and that paint reads the language to show.
    this.showingGivens = applied;
    const preview = this.preview;
    const session = this.trySession;
    if (givens.host !== undefined && Object.keys(givens.host).length > 0) {
      // Dotted names nest, as the test runner's drivers give them: `host.org.unit` reads `{ org: { unit } }`.
      const context: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(givens.host)) {
        const parts = name.split(".");
        let cursor = context;
        for (const part of parts.slice(0, -1)) {
          const next = Object.prototype.hasOwnProperty.call(cursor, part) ? cursor[part] : undefined;
          if (next === null || typeof next !== "object" || Array.isArray(next)) {
            cursor[part] = Object.create(null) as Record<string, unknown>;
          }
          cursor = cursor[part] as Record<string, unknown>;
        }
        cursor[parts[parts.length - 1] as string] = value;
      }
      applied.hostContext = context;
      if (preview) {
        this.applyTryHostContext(preview);
      }
      // Put back by the same seam once the showing is no longer held: Try it's own values return.
      applied.restores.push(() => {
        const current = this.preview;
        if (current) {
          this.applyTryHostContext(current);
        }
      });
    }
    const lists = Object.entries(givens.options ?? {});
    if (lists.length > 0) {
      const controller = this.sheetController();
      const sources = controller ? showingSourceIds(controller.snapshot()) : new Map<string, string>();
      let missed = false;
      for (const [path, items] of lists) {
        const sourceId = sources.get(path);
        if (!controller || sourceId === undefined) {
          missed = true;
          continue;
        }
        const prior = controller.simulatedDataSources().get(sourceId);
        applied.restores.push(() => controller.setSimulatedDataSource(sourceId, prior ? prior.map((item) => ({ ...item })) : undefined));
        // Each value its own label, as the test runner gives them (`given options for`).
        controller.setSimulatedDataSource(
          sourceId,
          items.map((item) => {
            const value = typeof item === "string" ? item : JSON.stringify(item);
            return { value, label: value };
          })
        );
      }
      if (missed) {
        applied.unapplied.push("options");
      }
    }
    if (givens.locale !== undefined) {
      if (session || !preview) {
        applied.unapplied.push("locale");
      } else {
        applied.locale = givens.locale;
        preview.setLocale(givens.locale);
        applied.restores.push(() => this.preview?.setLocale(this.ctrl?.currentLocale() ?? givens.locale!));
      }
    }
    if (givens.today !== undefined) {
      if (session || !preview) {
        applied.unapplied.push("today");
      } else {
        const prior = preview.today();
        preview.setToday(givens.today);
        applied.restores.push(() => preview.setToday(prior === "" ? undefined : prior));
      }
    }
  }

  /** Puts back what a showing's givens changed, last first. */
  private restoreShowingGivens(): void {
    const applied = this.showingGivens;
    if (!applied) {
      return;
    }
    this.showingGivens = undefined;
    const restore = (): void => {
      for (const undo of applied.restores.reverse()) {
        try {
          undo();
        } catch (error) {
          console.warn("datum-builder: a scenario's given could not be put back.", error);
        }
      }
    };
    if (this.givensLater) {
      queueMicrotask(restore);
    } else {
      restore();
    }
  }

  // --- Record -----------------------------------------------------------

  /** The Tests panel's listener while the canvas records what is done in Try it. */
  private recordingListener: TestsRecordListener | undefined;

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
    this.endRecording();
    this.recordingListener = listener;
    if (!this.previewingValue) {
      this.previewing = true;
    }
    if (this.recordingListener !== listener) {
      // Ended while Try it started.
      return () => undefined;
    }
    if (this.tryIt) {
      this.tryIt.recordingChanged();
    } else if (this.canvasFeaturesValue.tryIt) {
      // The chunk turns events into lines: it is fetched now even where the panel is not on show.
      // Its arrival is said (`ready`), so the panel takes the form as it was before the first
      // step, and Assert this can tell what that step moved.
      void this.startTry().then((tryIt) => {
        tryIt?.recordingChanged();
        if (tryIt && this.recordingListener === listener) {
          this.dispatchEvent(new CustomEvent<{ recording: boolean; ready: boolean }>("canvas-record-change", { detail: { recording: true, ready: true }, bubbles: true, composed: true }));
        }
      });
    }
    this.dispatchEvent(new CustomEvent<{ recording: boolean }>("canvas-record-change", { detail: { recording: true }, bubbles: true, composed: true }));
    return () => {
      if (this.recordingListener === listener) {
        this.endRecording();
      }
    };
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

  /** Ends the recording, what the chunk held back sent to its listener first, and says so. */
  private endRecording(): void {
    if (!this.recordingListener) {
      return;
    }
    this.recordingListener = undefined;
    this.tryIt?.recordingChanged();
    this.dispatchEvent(new CustomEvent<{ recording: boolean }>("canvas-record-change", { detail: { recording: false }, bubbles: true, composed: true }));
  }

  /** Puts back the preview's day after Try it lent it one; see {@link syncTryDay}. */
  private tryDayUndo: (() => void) | undefined;

  /**
   * Try it runs on the author's calendar day, as the form's runtime takes the local day when its
   * host gives none: the canvas's preview has no day of its own, so a rule reading `today()` or
   * `age()` would be tried with none and decide otherwise than the form, and a test recorded
   * from it could only end `scenario.clockUnset`. With the day lent, the rules on screen read
   * the day a recording's snapshot carries, and the panel writes it as the test's `given today`
   * line. Lent as Try it starts and taken back as it ends, so editing reads no clock. A preview
   * that already has a day (a showing's `given today`) keeps it; a mode's session runs a runtime
   * of its own and is left alone. Only the day lent is taken back: one set since is its own.
   */
  private syncTryDay(preview: BuilderPreviewRuntime): void {
    if (this.previewingValue && !this.trySession) {
      if (this.tryDayUndo === undefined && preview.today() === "") {
        const day = authorCalendarDay(new Date());
        preview.setToday(day);
        this.tryDayUndo = () => {
          if (preview.today() === day) {
            preview.setToday(undefined);
          }
        };
      }
      return;
    }
    const giveBack = this.tryDayUndo;
    this.tryDayUndo = undefined;
    giveBack?.();
  }

  /** The Try panel follows the answers typed into a session's runtime, as it does the preview's. */
  private watchSession(session: BuilderTrySession): void {
    if (this.sessionWatch?.runtime === session.runtime) {
      return;
    }
    this.sessionWatch?.stop();
    const stop = session.runtime.events().subscribe(FormEventType.COMPONENT_CHANGED, () => this.tryIt?.answersChanged());
    this.sessionWatch = { runtime: session.runtime, stop };
  }

  /**
   * Ends a mode's session: its form answers, raw as its store holds them
   * (the journey's own "@" keys aside), replace the canvas's, so Form and PDF see what was tried
   * and an answer cleared there stays cleared; then it is disposed.
   */
  private endTrySession(): void {
    const session = this.trySession;
    this.sessionWatch?.stop();
    this.sessionWatch = undefined;
    if (!session) {
      return;
    }
    this.trySession = undefined;
    const preview = this.preview;
    if (preview) {
      try {
        const state = session.runtime.state();
        // The JSON reading drops a key holding `undefined`, and an empty drawn grid row is
        // exactly such keys (`items[1].sku: undefined`). They go back in, so the grid reopens
        // with every row the person saw, a trailing empty one included.
        const raw = state.values as Record<string, unknown>;
        const answers = kernelJsonAnswers(raw);
        for (const key of Object.keys(raw)) {
          if (raw[key] === undefined && !key.startsWith("@")) {
            answers[key] = undefined;
          }
        }
        preview.replaceValues(answers, state.dirty);
      } catch (error) {
        console.warn("datum-builder: the answers tried could not be kept.", error);
      }
    }
    session.dispose();
  }

  /** What is tried while a mode's tree is on the canvas; `undefined` outside Try it or on the form's own canvas. */
  private tryingForm(): CanvasTryForm | undefined {
    return this.previewingValue ? this.tryFormValue : undefined;
  }

  /** The controller whose tree the sheet draws: the form's while a mode's workspace is tried, else the canvas's. */
  private sheetController(): BuilderController | undefined {
    return this.tryingForm()?.controller ?? this.ctrl;
  }

  /** The surface in the sheet's place, as the bar's tools see it: none while the form is tried over a mode's. */
  private shownSurface(): typeof this.surfaceShown {
    return this.tryingForm() ? undefined : this.surfaceShown;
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
    this.renderTryPanel();
  }

  /** Component ids the preview is currently hiding, for the properties panel's Tree tab. */
  public hiddenComponentIds(): ReadonlySet<string> {
    const hidden = new Set<string>();
    for (const [id, state] of this.preview?.effectiveStatesMap() ?? []) {
      if (!state.visible) {
        hidden.add(id);
      }
    }
    return hidden;
  }

  protected render(): void {
    // A change from anywhere else (an edit, an undo, a click, Try it) ends a keyboard move.
    this.mover?.end(true);
    if (!this.ctrl) {
      this.root.innerHTML = `${rootStyleMarkup(this.root, "panel", builderTokens())}<div class="panel"><p class="empty">${esc(this.words.text("shell.noController"))}</p></div>`;
      this.rendererEl = undefined;
      this.watchRenderer();
      this.preview = undefined;
      this.endTrySession();
      return;
    }
    /*
     * Try it in a mode's workspace draws the FORM: its tree, theme, renderers and
     * chrome in the mode's tree's place, by the form's controller. That controller differing
     * from the one painted last is what takes the renderer off its runtime below, so the form
     * arrives whole, and the mode's tree comes back whole after.
     */
    const trying = this.tryingForm();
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
    const otherTree = controller !== this.paintedController;
    const swapping = this.rendererEl !== undefined && otherTree;
    /*
     * The same controller drawing its tree as another sheet (a journey step in its cards' place:
     * `canvasRoot`, `canvasView` or `canvasJourneyView` swapped) is drawn in one go too, the
     * renderer off its runtime meanwhile. It is the same author's sheet, though: the pan, the
     * zoom and the fitted width stay as they were, and so does a test being shown.
     */
    const canvasRevision = controller.canvasRevision();
    const detaching = swapping || (this.rendererEl !== undefined && !otherTree && canvasRevision !== this.paintedCanvasRevision);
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
      if (otherTree) {
        // Another tree is the author's to zoom afresh; a fixed sheet is fitted again below.
        this.zoomChosen = false;
        this.appliedFixedWidth = undefined;
      }
      const ownZoom = this.surfaceShown?.zoom;
      if (otherTree && !trying && !ownZoom) {
        // Try it ended with no such viewer left to give its zoom back to.
        this.trySurfaceZoom = undefined;
      }
      if (otherTree && trying && ownZoom && this.trySurfaceZoom === undefined) {
        // Try it over a page viewer that zooms itself: its zoom is kept for after, and
        // the form drawn at as near it as the sheet's own zoom goes.
        this.trySurfaceZoom = this.zoomValue;
        this.zoomValue = Math.min(this.zoomValue, CANVAS_ZOOM_MAX);
        this.applyZoom();
      } else if (otherTree && !trying && ownZoom && this.trySurfaceZoom !== undefined) {
        // Back to editing: the viewer and the readout agree on the zoom it had.
        this.zoomValue = this.trySurfaceZoom;
        this.trySurfaceZoom = undefined;
        this.applyZoom();
        ownZoom(this.zoomValue);
      } else if (otherTree && this.zoomValue !== 1) {
        // At its own size too: a PDF page's zoom (a phone's Fit) never carries into the form,
        // whose phone canvas has no zoom to take it back with. A designer fits its
        // own page again once drawn.
        this.zoomValue = 1;
        this.applyZoom();
      } else {
        this.applyPan();
      }
    }

    // The panel shell is built once; thereafter only the preview repaints, so the renderer
    // element (and the caret inside whatever field is focused) survives every edit.
    if (!this.rendererEl) {
      const icons = this.iconSet();
      const t = (key: BuilderTextKey, params?: Record<string, string | number>): string => esc(this.words.text(key, params));
      this.root.innerHTML = `
        ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${CANVAS_PANEL_STYLES}${TRY_PANEL_PLACE_STYLES}`)}
        ${adoptRootStyles(this.root, "icons", icons.css) ? "" : `<style data-icon-css>${icons.css ?? ""}</style>`}
        <div class="panel panel--canvas">
          <p id="canvas-keys" class="sr-only">${t("canvas.keys")}</p>
          <p class="sr-only" aria-live="polite" data-canvas-announce></p>
          <div class="canvas-bar-zone" data-canvas-bar-zone>
            <div class="canvas-bar" data-canvas-bar role="toolbar" aria-label="${t("canvas.bar")}">
              <span class="canvas-stepper" data-canvas-stepper hidden>
                <button type="button" class="canvas-tool" data-stepper-go="-1" aria-label="${t("canvas.stepPrev")}" data-tip="${t("canvas.stepPrev")}">${strokeIcon("M15 18l-6-6 6-6")}</button>
                <span class="canvas-stepper-text" data-stepper-text aria-live="polite"></span>
                <button type="button" class="canvas-tool" data-stepper-go="1" aria-label="${t("canvas.stepNext")}" data-tip="${t("canvas.stepNext")}">${strokeIcon("M9 18l6-6-6-6")}</button>
              </span>
              <span class="canvas-previewing" data-previewing-note hidden>${t("canvas.previewing")}</span>
              <button type="button" class="canvas-tool canvas-more" data-canvas-more aria-expanded="false" aria-controls="canvas-more-pop" aria-label="${t("canvas.widthZoom")}" data-tip="${t("canvas.widthZoom")}">${strokeIcon("M5 12h.01M12 12h.01M19 12h.01")}</button>
              <span class="canvas-more-pop" id="canvas-more-pop" data-canvas-more-pop>
              <span class="canvas-actions" data-canvas-actions></span>
              <span class="canvas-devices" data-canvas-devices role="group" aria-label="${t("canvas.previewWidth")}">${DEVICE_WIDTHS.map(
                (device) => `<button type="button" class="canvas-tool" data-device-width="${device.width}" aria-label="${t(device.label)}" data-tip="${t(device.label)}" aria-pressed="false">${strokeIcon(device.glyph)}</button>`
              ).join("")}</span>
              <span class="canvas-zoom" data-canvas-zoom role="group" aria-label="${t("canvas.zoom")}">
                <button type="button" class="canvas-tool" data-canvas-zoom-go="out" aria-label="${t("canvas.zoomOut")}" data-tip="${t("canvas.zoomOutTip")}">${strokeIcon("M5 12h14")}</button>
                <button type="button" class="canvas-tool" data-canvas-zoom-go="in" aria-label="${t("canvas.zoomIn")}" data-tip="${t("canvas.zoomInTip")}">${strokeIcon("M12 5v14M5 12h14")}</button>
                <button type="button" class="canvas-tool canvas-zoom-word" data-canvas-zoom-go="fit" aria-label="${t("canvas.fitLabel")}" data-tip="${t("canvas.fitTip")}">${t("canvas.fit")}</button>
                <button type="button" class="canvas-tool canvas-zoom-word" data-canvas-zoom-go="actual" data-canvas-zoom-level aria-label="${t("canvas.actualLabel")}" data-tip="${t("canvas.actualTip")}">100%</button>
              </span>
              </span>
              <button type="button" class="canvas-try" data-try-it aria-pressed="false">${t("canvas.tryIt")}</button>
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
      this.placeModeActions();
      this.rendererEl.printTheme = this.printThemeValue;
      // The drag grips are drawn inside the renderer's shadow root, so the set's CSS goes there too.
      this.rendererEl.extraStyles = CANVAS_CHROME_STYLES + CANVAS_HOOK_STYLES + (icons.css ?? "");
      // A remote picture of the definition is held as it is drawn, not once it is on the page (the
      // browser asks for it the moment it has a `src`); the guard on the shadow root draws its button.
      this.rendererEl.creationScope = remoteImageCreationScope(() => isRemoteContentConfirmed(this.loadToken), () => this.ownerDocument);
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
        ...(controller.translationCatalog() !== undefined ? { translationCatalog: controller.translationCatalog() } : {}),
        // The form's locales, for a switcher the author placed in the form's chrome.
        localization: () => controller.localization(),
        // The PDF designer's layouts, so Try it's Preview PDF prints the one the answers choose.
        pdfConfiguration: () => this.pdfConfigurationValue?.()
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
      this.endTrySession();
      this.sessionFailedFor = undefined;
    }
    if (preview) {
      // Keeps the design-time values the author typed; only the tree and locale change. The
      // locale is the canvas's own (the bar's language, the chrome's switcher), whichever tree.
      // The journey page the tree is drawn as, from the controller drawn (never a tried form's
      // mode's): taken with the tree, so a change of either is drawn once.
      preview.setFormRoot(previewRoot, { journeyView });
      this.followShowingRoot(otherTree);
      // A test shown with its own `given locale` keeps that language while it is shown.
      preview.setLocale(this.showingGivens?.locale ?? this.ctrl.currentLocale());
      preview.setDataSourceResolver(controller.dataSourceResolver());
      preview.setDataSources(controller.dataSources());
      // A Languages Apply or a wording edit replaces the map: the canvas follows without a tree reset.
      preview.setTranslations(controller.translations());
      preview.setTranslationCatalog(controller.translationCatalog());
      // The host values Try it's Settings gave (preview state, never in the form): what `host.` rules read.
      this.applyTryHostContext(preview);
    }
    // Made as Try it starts, seeded from the one set of answers. One that will not start is said
    // once, and the shared preview is tried instead.
    if (trying && !this.trySession && preview && this.sessionFailedFor !== trying.mode && trying.mode.tryIt?.session) {
      try {
        const seed = preview.state();
        this.trySession = trying.mode.tryIt.session(kernelJsonAnswers(seed.values as Record<string, unknown>), seed.dirty);
        this.watchSession(this.trySession);
        this.applyTryHostContext(preview);
      } catch (error) {
        this.sessionFailedFor = trying.mode;
        console.warn(`datum-builder: the "${trying.mode.id}" mode's Try it did not start; the form is tried on the canvas's preview.`, error);
      }
    }
    if (preview) {
      this.syncTryDay(preview);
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
    renderer.toggleAttribute("data-db-root-selected", hooks !== undefined && controller.selectedComponentId() === controller.canvasRootId());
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
    const selectedId = controller.selectedComponentId();
    // Not while the form is tried over a mode's tree: the selection is the mode's, kept for after.
    if (!trying && selectedId !== this.revealedSelectionId) {
      this.revealedSelectionId = selectedId;
      if (selectedId !== undefined) {
        this.rendererEl.revealComponent(selectedId);
        if (this.addedSincePaint) {
          this.scrollToAdded(selectedId);
        }
      }
    }
    this.addedSincePaint = false;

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
        ? `<p class="note drop-error" data-tone="error" role="alert">${esc(controller.dropError)}</p>`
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
        this.syncSheetRoom(surface);
        this.centerSheetScroll();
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
      this.observeFit();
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
   * The canvas bar (device widths, Try it) and the selection bar, drawn from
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
    this.applyZoom();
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
      this.renderTryPanel();
    }
    // The column's width follows the workspace tried (the Journeys one draws the map in its card).
    canvasPane?.toggleAttribute("data-try-journeys", showTry && this.tryingForm()?.workspace === "journeys");
    const mode = showTry ? this.tryMode : "interactive";
    if (this.rendererEl && this.rendererEl.mode !== mode) {
      this.rendererEl.mode = mode;
    }
    const tryIt = this.root.querySelector<HTMLElement>("[data-try-it]");
    if (tryIt) {
      // Back to editing is never put away while trying (a surface that cannot be tried ends it first).
      tryIt.hidden = !tryable && !previewing;
      tryIt.setAttribute("aria-pressed", String(previewing));
      // Without the Try it panel the toggle only shows the form live: it says Preview, not Try it.
      writeText(tryIt, this.words.text(previewing ? "canvas.backToEditing" : this.canvasFeaturesValue.tryIt ? "canvas.tryIt" : "canvas.preview"));
    }
    const note = this.root.querySelector<HTMLElement>("[data-previewing-note]");
    if (note) {
      note.hidden = !previewing;
    }
    this.root.querySelector(".panel--canvas")?.toggleAttribute("data-previewing", previewing);
    // The stepper walks the tree drawn: the form's while it is tried over a mode's.
    this.syncStepper(this.sheetController() ?? controller);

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
    const showBar = !previewing && selected !== undefined && selected !== controller.canvasRootId() && surface?.selectionBar !== false;
    selectionZone.hidden = !showBar;
    canvasPane?.toggleAttribute("data-selection-shown", showBar);
    if (!showBar || selected === undefined) {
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
    disable("up", fixedNode || !place || place.index === 0);
    disable("down", fixedNode || !place || place.index >= count - 1);
    // Where it may go is worked out when asked: the dialog says so when it is nowhere.
    disable("move", fixedNode || !place);
    disable("duplicate", fixedNode);
    disable("delete", fixedNode);
    // A mode's action standing in for Delete words the button ("Take off this step").
    this.syncDeleteLabel();
    // Keep the bar's one Tab stop on an enabled button, the one last used where it still is.
    this.syncSelectionTools?.();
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
    const root = this.rendererEl?.shadowRoot;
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
  private syncCanvasBarShown(): void {
    const bar = this.root.querySelector<HTMLElement>("[data-canvas-bar]");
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
    this.root.querySelector<HTMLElement>(".panel--canvas")?.toggleAttribute("data-canvas-bar-shown", shown);
  }

  private syncStepper(controller: BuilderController, index?: number): void {
    const stepper = this.root.querySelector<HTMLElement>("[data-canvas-stepper]");
    if (!stepper) {
      return;
    }
    // A canvas that walks steps of its own (a journey's, one at a time) says where it is.
    const own = controller.canvasStepper();
    if (own) {
      stepper.hidden = false;
      this.syncCanvasBarShown();
      writeText(this.root.querySelector<HTMLElement>("[data-stepper-text]")!, this.words.text("canvas.stepper", { n: own.index + 1, total: own.total, label: own.label }));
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
    writeText(this.root.querySelector<HTMLElement>("[data-stepper-text]")!, this.words.text("canvas.stepper", { n: at + 1, total: subject.steps.length, label: step.label || step.id }));
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="-1"]')!.disabled = at === 0;
    stepper.querySelector<HTMLButtonElement>('[data-stepper-go="1"]')!.disabled = at >= subject.steps.length - 1;
  }

  /** Previous or next: the preview opens that step (as its indicator would), the selection stays. */
  private goStep(delta: number): void {
    const controller = this.sheetController();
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
    this.rendererEl?.revealComponent(subject.steps[next]!.id);
    this.syncStepper(controller, next);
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
   * Marks the drop zones on what was just drawn: where the binding drew each slot's
   * components, an empty slot's own zone, the root's. Only while editing: the form previewed or
   * tried is a person's, and takes no drops.
   */
  private markZones(): void {
    const root = this.rendererEl?.shadowRoot;
    const controller = this.sheetController();
    if (!root || !controller) {
      return;
    }
    const prompt = this.root.querySelector<HTMLElement>("[data-canvas-empty-root]");
    if (this.previewingValue || this.rendererEl?.canvasHooks === undefined) {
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
      const text = empty ? ((primary !== undefined ? slotEmptyHintsByComponent(view).get(view.id)?.get(primary) : undefined) ?? this.words.text("canvas.dropRoot")) : "";
      prompt.hidden = !empty || text === "";
      if (empty && text !== "") {
        writeText(prompt, text);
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
    const painted = colour !== "" && !colour.includes("var(") && colour !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(colour);
    if (painted) {
      surface.style.setProperty("--db-sheet-bg", colour);
    } else {
      surface.style.removeProperty("--db-sheet-bg");
    }
  }

  /**
   * Wakes the inspector when the draw that just landed moved how the selection is drawn: its
   * adapter (the first draw of a component just added, a binding picked) or what the binding
   * answers for its type. Said once per change, so a draw that moved nothing repaints nothing.
   */
  private syncDrawing(controller: BuilderController): void {
    const id = controller.selectedComponentId();
    const drawn = controller.drawingOf(id);
    const signal = JSON.stringify([controller.drawnByLine(id) ?? null, drawn?.answers ?? null]);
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
      this.markZones();
      this.syncSheetColour();
      const controller = this.sheetController();
      if (controller) {
        this.syncStepper(controller);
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
    this.runSelectionAction(action);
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

  /** See {@link deleteAction}. */
  private deleteActionValue: { componentId: string; label: string; run(): void } | undefined;
  /** Whether the bar's Delete button carries {@link deleteAction}'s words, to be put back when it goes. */
  private deleteRelabelled = false;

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
    this.syncDeleteLabel();
  }

  /** The Delete action for the selection now: the mode's (see {@link deleteAction}) when it names it. */
  private deleteActionFor(componentId: string | undefined): { label: string; run(): void } | undefined {
    const action = this.deleteActionValue;
    return action && componentId !== undefined && action.componentId === componentId ? action : undefined;
  }

  /** Words the bar's Delete as the mode's action for the selection, or puts its own words back. */
  private syncDeleteLabel(): void {
    const action = this.deleteActionFor(this.ctrl?.selectedComponentId());
    if (!action && !this.deleteRelabelled) {
      return;
    }
    const entry = SELECTION_ACTIONS.find((candidate) => candidate.id === "delete")!;
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-selection-action="delete"]')) {
      const label = action ? action.label : this.words.text(entry.label);
      button.setAttribute("aria-label", label);
      button.setAttribute("data-tip", action ? action.label : this.words.text(entry.tip ?? entry.label));
    }
    this.deleteRelabelled = action !== undefined;
  }

  private runSelectionAction(action: string): void {
    const controller = this.ctrl;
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
        this.guarded(() => this.withMover((mover) => mover.openDialog(selected)));
        return;
      case "duplicate":
        controller.requestDuplicate(selected);
        return;
      case "logic":
        if (this.canvasFeaturesValue.logic) {
          this.dispatchEvent(new CustomEvent<{ componentId: string }>("canvas-add-logic", { detail: { componentId: selected }, bubbles: true, composed: true }));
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
    const controller = this.ctrl;
    const host = this.root.querySelector<HTMLElement>("[data-canvas-prompt]");
    const pending = controller && !controller.isFixedNode(componentId) ? describeDelete(controller, componentId, this.wordsFor(undefined)) : undefined;
    if (!host || !controller || !pending) {
      return;
    }
    host.innerHTML = deleteConfirmHtml(pending, this.wordsFor(undefined));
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
  private syncDeleteConfirm(stale = false): void {
    const shown = this.deleteConfirmFor;
    if (!shown) {
      return;
    }
    const controller = this.ctrl;
    if (!stale && controller === shown.controller) {
      const id = shown.componentId;
      const now = controller.isFixedNode(id) ? undefined : describeDelete(controller, id, this.wordsFor(undefined));
      if (now && JSON.stringify(now) === shown.described) {
        return;
      }
    }
    this.closeDeleteConfirm();
  }

  private closeDeleteConfirm(): void {
    this.deleteConfirmFor = undefined;
    const host = this.root.querySelector<HTMLElement>("[data-canvas-prompt]");
    const dialog = host?.querySelector<HTMLDialogElement>("dialog");
    if (!host || !dialog) {
      return;
    }
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    }
    host.innerHTML = "";
    this.root.querySelector<HTMLElement>(".canvas-page")?.focus();
  }

  /**
   * A choice field's "No options yet": the field is selected through the unsaved-edits
   * guard, the inspector opened as Enter opens it, and its options editor put up. A selection
   * the guard holds (its prompt is up) goes no further.
   */
  private editOptionsOf(componentId: string): void {
    const controller = this.ctrl;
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
  private pendingEditOptions: string | undefined;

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
      queueMicrotask(() => this.openOptionsEditorOn(pending));
    }
  }

  private openOptionsEditorOn(componentId: string): void {
    this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
    const scope = this.getRootNode() as ParentNode;
    (scope.querySelector?.(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement | null | undefined)?.editOptions(componentId);
  }

  // --- Move to... and the keyboard move mode ----------------------------------------

  /**
   * The mover, once its chunk is in: `run` gets it then. A load that fails is forgotten (the
   * module's memo retries), and the canvas is as it was; nothing is said for a key press.
   */
  private withMover(run: (mover: CanvasMoveType) => void): void {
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
      controller: () => this.ctrl,
      root: this.root,
      previewRoot: () => this.previewRoot(),
      words: () => this.words,
      announce: (text) => this.announce(text),
      revealComponent: (componentId) => this.rendererEl?.revealComponent(componentId),
      showMarker: (zone, before) => {
        if (this.activeZone && this.activeZone !== zone) {
          this.activeZone.removeAttribute("data-db-drag-over");
        }
        this.activeZone = zone;
        zone.setAttribute("data-db-drag-over", "");
        const marker = this.ensureMarker();
        placeMarker(marker, zone, before, undefined, zone.dataset.axis === "horizontal" ? "horizontal" : "vertical");
        return marker;
      },
      clearMarker: () => this.clearDropIndicator(),
      focusCanvas: () => this.root.querySelector<HTMLElement>(".canvas-page")?.focus(),
      rtl: () => getComputedStyle(this).direction === "rtl"
    };
  }

  /** Arrow keys walk the components in reading order; the selection says where it landed. */
  private stepSelection(to: "next" | "previous" | "first" | "last" | "in" | "out"): void {
    const controller = this.ctrl;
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
        const announce = this.root.querySelector<HTMLElement>("[data-canvas-announce]");
        if (announce) {
          // The root that owns its chrome is said as its chrome is named.
          const label = ownsChrome && target === view ? owner.label : target.label || target.id;
          announce.textContent = this.words.text("canvas.position", { label, type: target.type, n: index + 1, total: order.length });
        }
      }
    };
    // Through the inspector's guard when it edits on another controller.
    if (target.id === controller.selectedComponentId()) {
      go();
    } else {
      this.guarded(go);
    }
  }

  /**
   * Selects `componentId` from a click: through the controller's own guard, and first through
   * {@link selectionGuard} when the selection moves. The component already selected is
   * selected again at once, as the controller does.
   */
  private selectAway(componentId: string | undefined, before?: () => void): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    if (componentId === controller.selectedComponentId()) {
      before?.();
      controller.requestSelect(componentId);
      return;
    }
    this.guarded(() => {
      before?.();
      controller.requestSelect(componentId);
    });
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
    this.surfaceShown = surface ? { zoom: options?.zoom, zoomable: options?.zoomable ?? false, tryable: options?.tryable ?? false, selectionBar: options?.selectionBar ?? true } : undefined;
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
    if (surface && this.tryingForm()) {
      // The form is tried in the surface's place: the surface stays put, out of sight, to come back as it was.
      host.hidden = true;
      page.toggleAttribute("data-surface", false);
      this.applyZoom();
      return;
    }
    // The surface's styles are the canvas root's to adopt where it can; a <style> beside the surface where it cannot.
    if (surface && adoptRootStyles(this.root, "surface", this.surfaceStyles)) {
      if (surface.parentElement !== host) {
        host.replaceChildren(surface);
      }
      host.hidden = false;
      page.toggleAttribute("data-surface", true);
      this.applyZoom();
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
      this.applyZoom();
      return;
    }
    host.replaceChildren();
    adoptRootStyles(this.root, "surface", undefined);
    host.hidden = true;
    page.toggleAttribute("data-surface", false);
    this.applyZoom();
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
  private extendedBinding: { base: LiveBinding; components: object | undefined; drawing: ComponentDrawing | undefined; binding: LiveBinding } | undefined;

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
    const base = chosen === undefined ? canvasDatumBinding() : typeof chosen === "string" ? (bindingById(chosen) ?? canvasDatumBinding()) : chosen;
    const memo = this.extendedBinding;
    if (memo && memo.base === base && memo.components === components && memo.drawing === drawing) {
      return memo.binding;
    }
    const laid = withComponentDrawing(base, drawing);
    const binding = components ? extendBinding(laid, { components }) : laid;
    this.extendedBinding = { base, components, drawing, binding };
    return binding;
  }

  /** The builder's words (the text catalog) for this panel's own chrome. */
  private readonly words = new BuilderWords();

  /** The builder's own language for its words (the text catalog's locale), not the form's. */
  public set textLocale(value: string | undefined) {
    if (this.words.locale !== value) {
      this.words.locale = value;
      this.onWordsChanged();
    }
  }

  /** A host's translations of the builder's words, by key; absent keys fall back to English. */
  public set textCatalog(value: BuilderTextCatalog | undefined) {
    if (this.words.catalog !== value) {
      this.words.catalog = value;
      this.onWordsChanged();
    }
  }

  /** The words options: the builder's own locale and catalog when the host set them, else the form's locale. */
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
  private onWordsChanged(): void {
    this.hooksMemo = undefined;
    if (this.rendererEl) {
      this.relabelShell();
    }
    this.paint();
  }

  private relabelShell(): void {
    const set = (selector: string, labels: { text?: BuilderTextKey; aria?: BuilderTextKey; tip?: BuilderTextKey; title?: BuilderTextKey }): void => {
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
      liveTypes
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
      ...(regionOwner ? { regionOwner: { id: regionOwner.id, label: () => this.regionOwnerNow?.label ?? regionOwner.label } } : {}),
      ...(partOf ? { partOf } : {})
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
    const rootId = this.ctrl?.canvasRootId();
    if (!rootId) {
      return undefined;
    }
    const zones = [
      ...(this.rendererEl?.shadowRoot?.querySelectorAll<HTMLElement>("[data-dropzone]") ?? [])
    ].filter((zone) => zone.dataset.parentId === rootId);
    const primary = this.ctrl?.canvasTreeView().slots[0]?.slotId;
    return zones.find((zone) => zone.dataset.slotId === primary) ?? zones[0];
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
      this.inertWatch = new MutationObserver(() => this.queueEditInertness());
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
      if (this.previewingValue && detail?.action === "submit" && panel && !panel.hidden) {
        // Pressed before the chunk is in (a click straight after Try it): it runs once it is.
        // Not if the author left Try it meanwhile: a Submit queued on the load dies with the panel.
        void this.startTry().then((tryIt) => {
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
      const locale = (event as CustomEvent<{ locale: string }>).detail?.locale;
      // Not while the form is tried over a designer: the switch is the tried form's own.
      if (locale && !this.tryingForm() && locale !== this.ctrl?.currentLocale()) {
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

    this.root.addEventListener("click", (event) => {
      const path = event.composedPath() as HTMLElement[];
      // The click a pan ends on (the same press) moved the sheet; it is not a click on the canvas.
      if (this.panEndedAt >= 0 && event.timeStamp - this.panEndedAt < 400) {
        this.panEndedAt = -1;
        return;
      }
      // A narrow canvas folds the width and zoom buttons behind one; a click
      // anywhere else puts them away again.
      const more = this.root.querySelector<HTMLElement>("[data-canvas-more]");
      if (path.some((el) => el?.dataset?.canvasMore !== undefined)) {
        this.toggleCanvasMore(more?.getAttribute("aria-expanded") !== "true");
        return;
      }
      if (more?.getAttribute("aria-expanded") === "true") {
        // A click outside the card puts it away; a mode's action run from it too, focus back on the button.
        const action = path.some((el) => el?.dataset?.canvasActions !== undefined);
        if (action || !path.some((el) => el?.dataset?.canvasMorePop !== undefined)) {
          this.toggleCanvasMore(false, action);
        }
      }
      // The canvas bar and the selection bar.
      const device = path.find((el) => el?.dataset?.deviceWidth !== undefined);
      if (device) {
        const width = Number(device.dataset.deviceWidth);
        this.ctrl?.setPreviewWidth(this.ctrl.previewWidth() === width ? undefined : width);
        return;
      }
      if (path.some((el) => el?.dataset?.tryPanel !== undefined)) {
        this.onTryClick(path);
        return;
      }
      const zoomGo = path.find((el) => el?.dataset?.canvasZoomGo !== undefined);
      if (zoomGo) {
        const go = zoomGo.dataset.canvasZoomGo;
        this.zoomTo(go === "in" ? this.zoomValue * CANVAS_ZOOM_STEP : go === "out" ? this.zoomValue / CANVAS_ZOOM_STEP : go === "fit" ? "fit" : 1);
        return;
      }
      const stepperGo = path.find((el) => el?.dataset?.stepperGo !== undefined);
      if (stepperGo) {
        this.goStep(Number(stepperGo.dataset.stepperGo));
        return;
      }
      if (path.some((el) => el?.dataset?.tryIt !== undefined)) {
        // Try it's panel takes the inspector's place, so edits not applied there are asked about
        // first: a prompt in a drawer put away would go unseen. Back to editing asks nothing.
        if (this.previewingValue || !this.ctrl) {
          this.previewing = !this.previewingValue;
        } else {
          this.ctrl.requestLeave(() => {
            this.previewing = true;
          });
        }
        return;
      }
      const action = path.find((el) => el?.dataset?.selectionAction !== undefined);
      if (action) {
        this.runSelectionAction(action.dataset.selectionAction!);
        return;
      }
      // A phone's Edit: the inspector's sheet, on the selection.
      if (path.some((el) => el?.dataset?.selectionEdit !== undefined)) {
        this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
        return;
      }
      if (path.some((el) => el?.dataset?.confirmCancel !== undefined)) {
        this.closeDeleteConfirm();
        return;
      }
      const confirmDelete = path.find((el) => el?.dataset?.confirmDelete !== undefined);
      if (confirmDelete) {
        const id = confirmDelete.dataset.confirmDelete!;
        const cascade = removesReferences(confirmDelete.closest("dialog"));
        this.closeDeleteConfirm();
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
      if (path.some((el) => el?.dataset?.moveCancel !== undefined)) {
        this.mover?.closeDialog();
        return;
      }
      if (path.some((el) => el?.dataset?.moveConfirm !== undefined)) {
        this.mover?.confirmDialog();
        return;
      }
      if (path.some((el) => el?.dataset?.selectionBar !== undefined || el?.dataset?.canvasBar !== undefined || el?.tagName === "DIALOG")) {
        return;
      }
      // Preview: the form is the person's, clicks are theirs; nothing is selected.
      if (this.previewingValue) {
        if (path.some((el) => el?.tagName === "A")) {
          event.preventDefault();
        }
        return;
      }

      // The click a sheet-edge drag ends on is part of the resize, not a canvas click — it
      // must not clear the selection.
      if (path.some((el) => el?.dataset?.sheetGrip !== undefined)) {
        return;
      }
      // A mode's surface (a PDF's pages) selects for itself on pointer events; the
      // click that follows a drag on it is not a click on empty canvas, and must not put down
      // the area that drag just drew.
      if (path.some((el) => el?.dataset?.canvasSurface !== undefined)) {
        return;
      }
      // A journey step's heading, counter or buttons (the hooks' box around those regions,
      // whatever binding drew them): the step is selected, never the button pressed.
      const region = path.find((el) => el?.dataset?.dbRegionOwner !== undefined);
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
        const buttons = region.dataset.dbRegion === "page-actions" || region.querySelector("[data-journey-continue], [data-journey-back]") !== null;
        const pressed = this.ctrl?.canvasRegionOwner();
        // A row of a Check answers step's list is in the heading's region: which row says what the step's Wording opens on.
        const row = buttons ? undefined : pressedReviewRow(region, path, event as MouseEvent);
        // Through the inspector's guard when it edits on another controller: Keep editing opens nothing.
        this.selectAway(owner, () => pressed?.onPress?.(buttons ? "buttons" : "heading", row));
        return;
      }

      // A container's own control — a tab, a step indicator entry, Continue or Back
      // — does what it does on the canvas: it shows that tab or step (the renderer has already
      // switched it), which is how an author reaches the drop zones of one not showing. Never a
      // selection. A field's controls are in its leaf (inert, or a designer's live face) and are
      // not the container's; nor is the canvas's own chrome (a grip, "No options yet").
      const containerControl = path.find(
        (el) =>
          el?.matches?.("button, a[href], summary, [role='tab']") === true &&
          el.closest?.(".db-node") !== null &&
          el.closest?.(".db-leaf, .db-handle") === null &&
          el.dataset?.noOptions === undefined
      );
      if (containerControl) {
        return;
      }

      // A previewed link must not navigate the host page; clicking it falls through to
      // select its component instead — the anchor analogue of swallowing
      // `datum-form-action` below.
      if (path.some((el) => el?.tagName === "A")) {
        event.preventDefault();
      }

      // Preview: the form is the person's, clicks are theirs; nothing is selected. In edit
      // anywhere on a field selects it, its own controls included: a field
      // is one click target, and Try it is where the author exercises their rules. The CSS
      // keeps the pointer off the controls; a click that reaches one anyway (a script's, a
      // label's forwarded click) does not tick, open or submit it.
      if (this.previewingValue) {
        return;
      }
      const control = event.composedPath()[0] as HTMLElement | undefined;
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
      const noOptions = path.find((el) => el?.dataset?.noOptions !== undefined);
      if (noOptions) {
        this.editOptionsOf(noOptions.dataset.noOptions!);
        return;
      }
      const node = path.find((el) => el?.classList?.contains?.("db-node"));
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
        this.selectAway(id);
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

    // Moving the sheet (the hand): a drag that starts on empty canvas, or any middle-button
    // drag. On the sheet, only where nothing is: a component's press is its own (select, drag
    // to move), a grip's is a resize, a mode's surface draws, and in Try it the form is the
    // person's. Window-level listeners for the drag's duration, as the grips do.
    this.root.addEventListener("pointerdown", (event) => {
      const pointer = event as PointerEvent;
      const page = this.root.querySelector<HTMLElement>(".canvas-page");
      const path = pointer.composedPath() as HTMLElement[];
      if (!page || !path.includes(page) || page.hasAttribute("data-surface") || this.panDrag) {
        return;
      }
      // On a phone a finger scrolls the page: the hand is the mouse's alone.
      if (this.hasAttribute("data-phone") && pointer.pointerType !== "mouse") {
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
            (this.previewingValue && el?.classList?.contains?.("canvas-surface"))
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
      this.panDrag = { pointerId: pointer.pointerId, startX: pointer.clientX, startY: pointer.clientY, originX: this.panX, originY: this.panY, moved: false, range: undefined };
      window.addEventListener("pointermove", this.onPanMove);
      window.addEventListener("pointerup", this.onPanEnd);
      window.addEventListener("pointercancel", this.onPanEnd);
    });

    // A phone's pinch: two fingers zoom a page that fixes its own width (a PDF
    // layout's); the form's own canvas is the phone's width and scrolls, so it has none.
    let pinch: { distance: number; zoom: number } | undefined;
    const spread = (touches: TouchList): number => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
    this.root.addEventListener(
      "touchstart",
      (event) => {
        const touch = event as TouchEvent;
        if (touch.touches.length === 2 && this.hasAttribute("data-phone") && this.sheetController()?.sheetWidth() !== undefined) {
          pinch = { distance: spread(touch.touches), zoom: this.zoomValue };
        }
      },
      { passive: true }
    );
    this.root.addEventListener(
      "touchmove",
      (event) => {
        const touch = event as TouchEvent;
        if (!pinch || touch.touches.length !== 2) {
          return;
        }
        touch.preventDefault();
        const distance = spread(touch.touches);
        if (pinch.distance > 0) {
          this.zoomTo(pinch.zoom * (distance / pinch.distance));
        }
      },
      { passive: false }
    );
    const endPinch = (event: Event): void => {
      if ((event as TouchEvent).touches.length < 2) {
        pinch = undefined;
      }
    };
    this.root.addEventListener("touchend", endPinch);
    this.root.addEventListener("touchcancel", endPinch);

    // Custom preview width: drag either edge of the sheet. Window-level move/up listeners
    // are attached only for the drag's duration.
    this.root.addEventListener("mousedown", (event) => {
      const grip = (event.target as HTMLElement)?.dataset?.sheetGrip;
      if (grip !== "left" && grip !== "right") {
        return;
      }
      const surface = this.root.querySelector<HTMLElement>(".canvas-surface");
      // The grips are hidden while the tree fixes the width; a stray hit on one must not
      // start a drag the sheet would not honour. The tree is the sheet's: the tried form's over a mode's.
      if (!surface || this.sheetController()?.sheetWidth() !== undefined) {
        return;
      }
      this.sheetDrag = {
        edge: grip,
        startX: (event as MouseEvent).clientX,
        startW: surface.getBoundingClientRect().width / this.zoomValue
      };
      event.preventDefault();
      window.addEventListener("mousemove", this.onSheetDrag);
      window.addEventListener("mouseup", this.onSheetDragEnd);
    });

    this.root.addEventListener("dragstart", (event) => {
      const dragEvent = event as DragEvent;
      const path = dragEvent.composedPath() as HTMLElement[];
      const handle = path.find((el) => el?.dataset?.dbHandle !== undefined);
      const componentId = handle?.dataset.dbHandle;
      const node = path.find((el) => el?.classList?.contains?.("db-node"));
      if (!dragEvent.dataTransfer || !componentId || !this.ctrl) {
        return;
      }
      writeDragPayload(dragEvent.dataTransfer, this.ctrl.dragPayloadForComponent(componentId));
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

    this.root.addEventListener("dragover", (event) => {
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
      const view = this.dragPlaces === undefined ? this.ctrl?.canvasTreeView() : undefined;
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

    this.root.addEventListener("dragleave", (event) => {
      // Only clear when the pointer actually left the panel, not on inner boundaries.
      const related = (event as DragEvent).relatedTarget as Node | null;
      if (!related || !this.root.contains(related)) {
        this.clearDropIndicator();
      }
    });

    this.root.addEventListener("dragend", () => {
      this.clearDragging();
      this.clearDropIndicator();
    });

    this.root.addEventListener("drop", (event) => {
      const dragEvent = event as DragEvent;
      dragEvent.preventDefault();
      const target = this.dropTarget;
      this.clearDragging();
      this.clearDropIndicator();
      if (!dragEvent.dataTransfer || !this.ctrl || !target) {
        return;
      }
      this.ctrl.applyDrop(dragEvent.dataTransfer, target.parentId, target.slotId, target.index);
    });

    this.root.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      // The keyboard move mode has every key while it is on.
      if (this.mover?.active) {
        this.mover.key(keyEvent);
        return;
      }
      const undoKey = (keyEvent.metaKey || keyEvent.ctrlKey) && (keyEvent.key.toLowerCase() === "z" || keyEvent.key.toLowerCase() === "y");
      // In a field of the form being tried, undo is the field's own, never the builder's.
      if (undoKey && this.previewingValue && this.rendererEl && keyEvent.composedPath().includes(this.rendererEl)) {
        keyEvent.stopPropagation();
        return;
      }
      // A modal dialog over the canvas (the Delete prompt, Move to...) keeps Undo away from the
      // form under it, as Languages does: the dialog asks about the form as it stands.
      if (undoKey && (keyEvent.target as HTMLElement | null)?.closest?.("dialog")) {
        return;
      }
      if ((keyEvent.metaKey || keyEvent.ctrlKey) && keyEvent.key.toLowerCase() === "z") {
        keyEvent.preventDefault();
        this.stepHistory(keyEvent.shiftKey ? "redo" : "undo");
        return;
      }
      // Escape puts the folded width and zoom buttons away, focus back on the button that opened them.
      if (keyEvent.key === "Escape" && this.root.querySelector("[data-canvas-more]")?.getAttribute("aria-expanded") === "true") {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        this.toggleCanvasMore(false, true);
        return;
      }
      // The selection bar is one Tab stop, its arrows roved by rovingToolbar; Escape goes back to the canvas.
      const inBar = (keyEvent.composedPath() as HTMLElement[]).some((el) => el?.dataset?.selectionBar !== undefined);
      if (inBar && keyEvent.key === "Escape") {
        this.root.querySelector<HTMLElement>(".canvas-page")?.focus();
        return;
      }
      // The canvas's own keys, on the canvas itself, in edit mode.
      // The canvas's Tab stop is its scrolling page, so Page Up, Page Down and Space scroll it.
      const onCanvas = (keyEvent.composedPath()[0] as HTMLElement | undefined)?.classList?.contains("canvas-page");
      if (!onCanvas || this.previewingValue) {
        return;
      }
      const key = keyEvent.key;
      // Zoom, as on the journey map: + and - step, 0 fits the whole form.
      if (!keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey && ["+", "=", "-", "_", "0"].includes(key)) {
        keyEvent.preventDefault();
        this.zoomTo(key === "0" ? "fit" : key === "-" || key === "_" ? this.zoomValue / CANVAS_ZOOM_STEP : this.zoomValue * CANVAS_ZOOM_STEP);
        return;
      }
      // Shift with an arrow moves the sheet, as a drag on empty canvas does; 0 (Fit) centres it again.
      if (keyEvent.shiftKey && !keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey && key.startsWith("Arrow")) {
        keyEvent.preventDefault();
        const step = (axis: "x" | "y", sign: number) => (axis === "x" ? this.panTo(this.panX + sign * PAN_STEP, this.panY) : this.panTo(this.panX, this.panY + sign * PAN_STEP));
        if (key === "ArrowLeft" || key === "ArrowRight") {
          step("x", key === "ArrowRight" ? 1 : -1);
        } else if (key === "ArrowUp" || key === "ArrowDown") {
          step("y", key === "ArrowDown" ? 1 : -1);
        }
        return;
      }
      if (keyEvent.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
        keyEvent.preventDefault();
        this.runSelectionAction(key === "ArrowUp" ? "up" : "down");
      } else if (key === "ArrowDown" || key === "ArrowUp") {
        keyEvent.preventDefault();
        this.stepSelection(key === "ArrowDown" ? "next" : "previous");
      } else if (key === "ArrowRight" || key === "ArrowLeft") {
        // Into a container's first component, or out to the container; the
        // inline direction flips them in a right-to-left page.
        keyEvent.preventDefault();
        const rtl = getComputedStyle(this).direction === "rtl";
        this.stepSelection((key === "ArrowRight") !== rtl ? "in" : "out");
      } else if (key === "Home" || key === "End") {
        keyEvent.preventDefault();
        this.stepSelection(key === "Home" ? "first" : "last");
      } else if ((key === "m" || key === "M") && !keyEvent.altKey && !keyEvent.metaKey && !keyEvent.ctrlKey) {
        // Move mode: the arrows choose any place it may go, Enter moves it there.
        keyEvent.preventDefault();
        this.guarded(() => this.withMover((mover) => mover.start()));
      } else if (key === "Delete" || key === "Backspace") {
        keyEvent.preventDefault();
        this.runSelectionAction("delete");
      } else if (key === "Escape") {
        this.selectAway(undefined);
      } else if (key === "Enter" && this.ctrl?.selectedComponentId() !== undefined) {
        keyEvent.preventDefault();
        this.dispatchEvent(new CustomEvent("canvas-edit-selection", { bubbles: true, composed: true }));
      }
    });
    this.root.addEventListener("cancel", (event) => {
      // Escape in the delete prompt: the browser closes the dialog; the canvas takes focus back.
      if ((event.target as HTMLElement | null)?.dataset?.deletePrompt !== undefined) {
        event.preventDefault();
        this.closeDeleteConfirm();
      }
      // Escape in the Move to... dialog: nothing moves, the canvas takes focus back.
      if ((event.target as HTMLElement | null)?.dataset?.movePrompt !== undefined) {
        event.preventDefault();
        this.mover?.closeDialog();
      }
    }, true);
    // The Move to... dialog's selects: another place lists its positions; a position turns Move on or off.
    this.root.addEventListener("change", (event) => this.mover?.changed(event.target as HTMLElement | null));
  }

  private clearDragging(): void {
    this.dragSourceNode = undefined;
    this.rendererEl?.shadowRoot
      ?.querySelector(".db-node.db-dragging")
      ?.classList.remove("db-dragging");
  }
}

export function defineBuilderPanels(): void {
  if (!canDefineCustomElements()) {
    return;
  }
  defineDatumLocaleSelectElement();
  if (!customElements.get(DATUM_BUILDER_TOOLBAR_TAG)) {
    customElements.define(DATUM_BUILDER_TOOLBAR_TAG, DatumBuilderToolbarElement);
  }
  if (!customElements.get(DATUM_BUILDER_CANVAS_TAG)) {
    customElements.define(DATUM_BUILDER_CANVAS_TAG, DatumBuilderCanvasElement);
  }
  if (!customElements.get(DATUM_BUILDER_PROPERTIES_TAG)) {
    customElements.define(DATUM_BUILDER_PROPERTIES_TAG, DatumBuilderPropertiesElement);
  }
  if (!customElements.get(DATUM_BUILDER_FORM_PANEL_TAG)) {
    customElements.define(DATUM_BUILDER_FORM_PANEL_TAG, DatumBuilderFormPanelElement);
  }
}
