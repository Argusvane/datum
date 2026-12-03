/**
 * The base every builder panel extends: the shadow root, the controller it listens to, the
 * paints it holds and makes up, and the markup guard. Separate from the panels so a lazy panel
 * (Header & footer, Variables, Tests) extends it without reaching for the docked panels' code.
 */
import {
  BuilderController,
  type BuilderChangeEvent,
  type BuilderChangeReason
} from "../../controller/builder-controller.js";
import { HTMLElementBase } from "../../../render/web-component/custom-element-base.js";
import { defaultIconSet, type IconSet } from "../../../render/icons/icon-set.js";

/**
 * Base for the independently-usable builder panels. Assign a shared
 * {@link BuilderController} via the `controller` property; the panel re-renders on every
 * controller `change` / `selection`. It stops listening while out of the document and listens
 * again when put back, so a panel moved in the DOM keeps its controller.
 */
export abstract class BuilderPanelElement extends HTMLElementBase {
  protected readonly root: ShadowRoot;
  protected ctrl: BuilderController | undefined;
  /**
   * Whether the controller on the panel is the builder's own — the form, the primary mode —
   * rather than another mode's. The form-level controls, the properties panel's
   * Localization section and the canvas's locale switcher, edit and read
   * `FormDefinition.localization`, which belongs to the form alone: another mode's tree (a
   * PDF layout) declares the form's locales so its own text is authored per locale, but has
   * no localization of its own to edit. The shell sets this as it re-points the panels; a
   * panel used on its own is the form's.
   */
  protected primaryValue = true;
  private iconsValue: IconSet | undefined;
  private unsub: Array<() => void> = [];
  /** What this panel last wrote into its root; see {@link writeMarkup}. */
  private lastMarkup: string | undefined;
  /** Depth of {@link suspendPaints} calls: a caller setting several properties paints once. */
  private suspended = 0;
  /** Set when a paint was skipped, so it is made up as soon as the panel can draw again. */
  private missedPaint = false;
  /**
   * Where the panel's own Undo and Redo keys go: the shell's one method, which asks
   * the mode's history first (a journey's Step view undoes over the form and the journey). No
   * paint. Unset (a panel used on its own): the panel's controller's own Undo and Redo.
   */
  public historyStep: ((controller: BuilderController, direction: "undo" | "redo") => void) | undefined;

  /** Undo or Redo from the panel's keys: through {@link historyStep} when the shell set one, else on the panel's controller. */
  protected stepHistory(direction: "undo" | "redo"): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    if (this.historyStep) {
      this.historyStep(controller, direction);
    } else if (direction === "undo") {
      controller.undo();
    } else {
      controller.redo();
    }
  }

  /**
   * Paints — unless there is nobody to paint to. A panel behind its strip item is not on
   * screen, and a caller part-way through setting several properties has not finished saying
   * what to draw; either way the paint is skipped and made up the moment the panel can draw
   * again. Everything inside the panel asks for a paint this way, so the panel is drawn once
   * per thing that actually changed rather than once per property that was assigned.
   */
  protected paint(): void {
    if (this.suspended > 0 || this.hidden) {
      this.missedPaint = true;
      return;
    }
    this.missedPaint = false;
    this.render();
  }

  /**
   * Holds this panel's paints until the matching {@link resumePaints}. Synchronous, so a
   * caller that sets a controller, an icon set and a label in a row still leaves the panel
   * painted by the time it returns — just once instead of three times.
   */
  public suspendPaints(): void {
    this.suspended += 1;
  }

  public resumePaints(): void {
    this.suspended = Math.max(0, this.suspended - 1);
    if (this.suspended === 0 && this.missedPaint) {
      this.paint();
    }
  }

  /**
   * What the panel does when its controller reports a change. Every panel repaints by
   * default; one whose content cannot depend on what the change was says so by overriding
   * this, and is spared building markup it would then throw away (see {@link writeMarkup}).
   * The event itself comes along for a panel that reads more than the reason (`live`, a draft
   * write under a box still being typed into, see {@link BuilderChangeEvent}).
   */
  protected onControllerChange(_reason: BuilderChangeReason, _event?: BuilderChangeEvent): void {
    this.paint();
  }

  /** The same, for a change of selection. */
  protected onSelectionChange(): void {
    this.paint();
  }

  /** The canvas drew the form and how the selection is drawn moved (`BuilderController.drawingChanged`); nothing to do by default. */
  protected onDrawingChange(): void {}

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
  }

  /**
   * The icon set the panel's chrome is drawn from. Unset, the default set —
   * whatever the page registered with `setDefaultIconSet`, else the engine's own drawings.
   * The shell forwards its `options.icons` here; a panel used on its own takes it directly.
   */
  public set icons(value: IconSet | undefined) {
    if (this.iconsValue === value) {
      return;
    }
    this.iconsValue = value;
    this.onIconsChange();
  }

  public get icons(): IconSet | undefined {
    return this.iconsValue;
  }

  /** The set to draw with right now. */
  protected iconSet(): IconSet {
    return this.iconsValue ?? defaultIconSet();
  }

  /** The set's CSS for this panel's shadow root; empty when the set needs none. */
  protected iconCss(): string {
    return this.iconSet().css ?? "";
  }

  /** A full repaint by default; a panel whose shell is built once repaints its glyphs instead. */
  protected onIconsChange(): void {
    this.paint();
  }

  public set controller(controller: BuilderController | undefined) {
    this.teardown();
    this.ctrl = controller;
    this.subscribe();
    this.paint();
  }

  public get controller(): BuilderController | undefined {
    return this.ctrl;
  }

  public set primary(value: boolean) {
    if (this.primaryValue === value) {
      return;
    }
    this.primaryValue = value;
    this.paint();
  }

  public get primary(): boolean {
    return this.primaryValue;
  }

  public get collapsed(): boolean {
    return this.hasAttribute("collapsed");
  }

  public set collapsed(value: boolean) {
    if (value) {
      this.setAttribute("collapsed", "");
    } else {
      this.removeAttribute("collapsed");
    }
    this.paint();
  }

  static get observedAttributes(): string[] {
    return ["collapsed", "hidden"];
  }

  public attributeChangedCallback(_name: string): void {
    // `hidden` coming off is what makes a deferred paint due; `paint` works that out itself.
    this.paint();
  }

  public connectedCallback(): void {
    // Back in the document after a move: the subscriptions the disconnect dropped come back.
    // The paint draws whatever the controller did meanwhile.
    if (this.unsub.length === 0) {
      this.subscribe();
    }
    this.paint();
  }

  public disconnectedCallback(): void {
    this.teardown();
  }

  /** Listens to the controller on the panel, if there is one; {@link teardown} stops it. */
  private subscribe(): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    this.unsub.push(controller.on("change", (event) => this.onControllerChange(event.reason, event)));
    this.unsub.push(controller.on("selection", () => this.onSelectionChange()));
    this.unsub.push(controller.on("drawing", () => this.onDrawingChange()));
  }

  private teardown(): void {
    for (const off of this.unsub) {
      off();
    }
    this.unsub = [];
  }

  protected toggleCollapsed(): void {
    this.collapsed = !this.collapsed;
    this.dispatchEvent(
      new CustomEvent("panel-toggle", {
        detail: { collapsed: this.collapsed },
        bubbles: true,
        composed: true
      })
    );
  }

  /**
   * Writes `markup` into the panel's root, unless that is already exactly what the panel
   * shows — in which case nothing is touched and this answers `false`, so the caller can skip
   * the work that follows a paint (re-binding, restoring focus, mounting an editor).
   *
   * A docked panel hears every change its controller reports, which is every keystroke of a
   * draft edit: the palette redrew its whole catalogue, and the Form panel its
   * whole root, while an author typed a field's label into the inspector. The outline was
   * given a guard of its own for this reason; this is that guard for the rest, and it cannot
   * change what a panel shows, since the markup it skips is the markup already there.
   */
  protected writeMarkup(markup: string): boolean {
    if (markup === this.lastMarkup) {
      return false;
    }
    this.lastMarkup = markup;
    this.root.innerHTML = markup;
    return true;
  }

  /** What the panel currently shows, for a caller that must compare before tearing anything down. */
  protected shownMarkup(): string | undefined {
    return this.lastMarkup;
  }

  /** The panel's DOM has moved on from its last markup in place (a typed box's text): the next paint writes the markup whatever it is. */
  protected forgetMarkup(): void {
    this.lastMarkup = undefined;
  }

  protected abstract render(): void;
}

/**
 * A panel's title is a real heading (h2, the level the shell gives its drawers) that looks as the
 * old title div did: the heading's own margins and size are reset, and the strong inside keeps
 * the panel-head look. `panel-title--hidden` keeps the heading for assistive technology when the
 * panel draws no visible title (the Components palette).
 */
export const PANEL_TITLE_STYLES = `
  .panel-title { margin: 0; font: inherit; color: inherit; }
  .panel-title--hidden {
    position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
`;
