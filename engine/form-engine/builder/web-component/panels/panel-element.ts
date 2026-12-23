/**
 * The base every builder panel extends: when it listens to its controller, the paints it holds
 * and makes up, and the markup guard (the shadow root, the controller, the Undo and Redo keys and
 * the words are {@link BuilderControllerElement}'s). Separate from the panels so a lazy panel
 * (Header & footer, Variables, Tests) extends it without reaching for the docked panels' code.
 */
import type {
  BuilderController,
  BuilderChangeEvent,
  BuilderChangeReason
} from "../../controller/builder-controller.js";
import { defaultIconSet, type IconSet } from "../../../render/icons/icon-set.js";
import { BuilderControllerElement } from "../controller-element.js";

/**
 * Base for the independently-usable builder panels. Assign a shared
 * {@link BuilderController} via the `controller` property; the panel re-renders on every
 * controller `change` / `selection`. It stops listening while out of the document and listens
 * again when put back, so a panel moved in the DOM keeps its controller.
 */
export abstract class BuilderPanelElement extends BuilderControllerElement {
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
  /** What this panel last wrote into its root; see {@link writeMarkup}. */
  private lastMarkup: string | undefined;
  /** Depth of {@link suspendPaints} calls: a caller setting several properties paints once. */
  private suspended = 0;
  /** See {@link covered}. */
  private coveredValue = false;
  /**
   * Paints — unless there is nobody to paint to. A panel behind its strip item, or one another
   * workspace's surface stands in place of ({@link covered}), is not on screen, and a caller
   * part-way through setting several properties has not finished saying what to draw; either way
   * the paint is skipped and made up the moment the panel can draw again. Everything inside the
   * panel asks for a paint this way, so the panel is drawn once per thing that actually changed
   * rather than once per property that was assigned.
   */
  protected paint(): void {
    if (this.suspended > 0 || this.hidden || this.coveredValue) {
      this.owePaint();
      if (this.coveredValue) {
        this.passedOver();
      }
      return;
    }
    this.painted();
    this.render();
  }

  /**
   * Whether the workspace on the page shows its own surface in this panel's place. The shell says
   * so, and nothing else does: a panel used on its own is never covered. Covered, the panel draws
   * nothing; uncovering it draws what it missed, once and before this returns, so the page never
   * shows the panel as it was. What reads the drawing meanwhile asks {@link drawMissed} first.
   */
  public get covered(): boolean {
    return this.coveredValue;
  }

  public set covered(value: boolean) {
    if (value === this.coveredValue) {
      return;
    }
    this.coveredValue = value;
    if (!value) {
      this.makeUpPaint();
    }
  }

  /**
   * Draws now what the panel missed while {@link covered}, if anything: for a reader of what the
   * panel draws, or of what drawing works out, while nobody sees it.
   */
  protected drawMissed(): void {
    if (this.coveredValue && this.owesPaint && this.suspended === 0 && !this.hidden) {
      this.painted();
      this.render();
    }
  }

  /**
   * A change passed over because the panel is {@link covered}: nothing by default. A panel whose
   * paints also keep state that goes by every change, not by the last one, keeps it here.
   */
  protected passedOver(): void {}

  /**
   * Takes the dialogs the panel drew off the page. The shell calls it as the panel leaves the
   * screen, and hiding the panel does: what is not drawn cannot be answered, and a modal dialog
   * would keep the rest of the page inert behind it. A panel whose own state puts a dialog up
   * clears it too.
   */
  public closeDialogs(): void {
    const dialogs = this.root.querySelectorAll("dialog");
    if (dialogs.length === 0) {
      return;
    }
    for (const dialog of dialogs) {
      dialog.remove();
    }
    // The markup last written is no longer what the panel shows.
    this.forgetMarkup();
    this.owePaint();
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
    if (this.suspended === 0) {
      this.makeUpPaint();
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
    this.ctrl = controller;
    this.listen();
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

  public attributeChangedCallback(name: string): void {
    if (name === "hidden" && this.hidden) {
      this.closeDialogs();
    }
    // `hidden` coming off is what makes a deferred paint due; `paint` works that out itself.
    this.paint();
  }

  public connectedCallback(): void {
    // Back in the document after a move: the subscriptions the disconnect dropped come back.
    // The paint draws whatever the controller did meanwhile.
    if (!this.listening) {
      this.listen();
    }
    this.paint();
  }

  public disconnectedCallback(): void {
    this.unlisten();
  }

  /** A panel hears the controller's changes, its selection and its drawing. */
  protected override listeners(controller: BuilderController): Array<() => void> {
    return [
      controller.on("change", (event) => this.onControllerChange(event.reason, event)),
      controller.on("selection", () => this.onSelectionChange()),
      controller.on("drawing", () => this.onDrawingChange())
    ];
  }

  /** The builder's words changed: a full repaint by default. */
  protected override onWordsChange(): void {
    this.paint();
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
