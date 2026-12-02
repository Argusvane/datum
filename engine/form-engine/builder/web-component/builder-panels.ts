import type { BuilderChangeReason, BuilderComponentType } from "../controller/builder-controller.js";
import { BuilderWords, type BuilderTextCatalog, type BuilderTextOptions } from "../logic/builder-texts.js";
import { canDefineCustomElements } from "../../render/web-component/custom-element-base.js";
import { writeDragPayload } from "../drag-drop/html5-drag-drop.js";
import { defineDatumLocaleSelectElement } from "../../render/web-component/locale-select-element.js";
import { rootStyleMarkup } from "../../render/web-component/root-styles.js";
import type { BuilderTrySubmitDetail } from "./try-it-types.js";
import {
  builderTokens,
  paletteGroupsHtml,
  esc,
  TOOLBAR_STYLES
} from "./builder-shared.js";
import { DATUM_BUILDER_TOOLBAR_TAG, DATUM_BUILDER_CANVAS_TAG, DATUM_BUILDER_PROPERTIES_TAG, DATUM_BUILDER_FORM_PANEL_TAG } from "./panels/panel-shared.js";
import { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panels/panel-element.js";
import { DatumBuilderPropertiesElement } from "./panels/inspector-element.js";
import { DatumBuilderFormPanelElement } from "./panels/form-panel-element.js";
import { DatumBuilderCanvasElement } from "./panels/canvas-element.js";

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
export { DatumBuilderCanvasElement } from "./panels/canvas-element.js";
export type { CanvasTryForm } from "./panels/canvas-element.js";

export type { BuilderTrySubmitDetail } from "./try-it-types.js";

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
