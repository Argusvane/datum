/**
 * What every builder element that draws from a {@link BuilderController} shares: the docked and
 * lazy panels (through `BuilderPanelElement`) and the workspace surfaces (Logic, Data, Languages,
 * Print, Overview). The docked panels import it, so it rides in the eager builder: it imports no
 * surface, no area's English table and nothing else that loads lazily.
 */
import type { BuilderController } from "../controller/builder-controller.js";
import { BuilderWords, type BuilderTextCatalog } from "../logic/builder-texts.js";
import { HTMLElementBase } from "../../render/web-component/custom-element-base.js";

/**
 * The shadow root, the controller, the listening to it, the Undo and Redo keys and the builder's
 * words, for a panel or a workspace surface.
 *
 * When to listen is the subclass's, and so are the `controller` accessor and the connect and
 * disconnect callbacks: a panel starts listening as soon as a controller is assigned, connected or
 * not, and does not compare the new controller with the old (the shell assigns the same one on
 * every sync and relies on the repaint that follows); a surface listens only while connected,
 * does not start over for an assignment of the controller it has (Data and Logic, once shown, use
 * it to draw what they missed while hidden: {@link makeUpPaint}), and does its own work around the
 * swap and around connecting (Logic's leave guard and change stamp, Print's pending writes and
 * observers, Languages' pending cells). Unifying those would change what each does.
 */
export abstract class BuilderControllerElement extends HTMLElementBase {
  protected readonly root: ShadowRoot;
  protected ctrl: BuilderController | undefined;
  /** The builder's words (the text catalog), English until the host sets a locale or catalog. */
  protected readonly words: BuilderWords;
  /** What {@link listen} took from the controller, to give back in {@link unlisten}. */
  private offs: Array<() => void> = [];
  /** A change came while the element was off screen, and is not drawn yet ({@link owePaint}). */
  private paintOwed = false;
  /**
   * Where the element's own Undo and Redo keys go: the shell's one method, which asks
   * the mode's history first (a journey's Step view undoes over the form and the journey). No
   * paint. Unset (an element used on its own): the element's controller's own Undo and Redo.
   */
  public historyStep: ((controller: BuilderController, direction: "undo" | "redo") => void) | undefined;

  /**
   * `words`: the table the element reads. A workspace surface passes its area's (`areaWords()`),
   * which also reads the English its lazy chunk carries; a panel the core table's.
   */
  constructor(words: BuilderWords = new BuilderWords()) {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.words = words;
  }

  /** Undo or Redo from the element's keys: through {@link historyStep} when the shell set one, else on the element's controller. */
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

  /** Subscribes to what the element hears from `controller`; answers the unsubscribe functions. */
  protected abstract listeners(controller: BuilderController): Array<() => void>;

  /**
   * Listens to the controller on the element, if there is one, after letting go of what it
   * listened to before. An element the shell drops (a reconnect replaces its markup) would
   * otherwise stay in the controller's listener list for the controller's life, so it lets go on
   * disconnect ({@link unlisten}) and listens again on connect. The controller itself stays: the
   * `controller` setter owns that, and clearing it would also clear the controller's single
   * leave-guard slot.
   */
  protected listen(): void {
    this.unlisten();
    if (this.ctrl) {
      this.offs = this.listeners(this.ctrl);
    }
  }

  /** Stops listening to the controller; the controller stays on the element. */
  protected unlisten(): void {
    for (const off of this.offs) {
      off();
    }
    this.offs = [];
  }

  /** Whether the element is listening to a controller now. */
  protected get listening(): boolean {
    return this.offs.length > 0;
  }

  /** Draws the element from its controller as it stands. */
  protected abstract paint(): void;

  /**
   * Whether the shell hides the host the element sits in: another workspace is on. Languages and
   * Print, which do more than draw when they are hidden or shown again, are told so (`shown`) and
   * answer from that.
   */
  protected get hostHidden(): boolean {
    return this.parentElement?.hidden === true;
  }

  /**
   * Draws a change; while the host is hidden nobody sees a paint, and a keystroke in Form would
   * pay for a whole surface, so it is only noted, for {@link makeUpPaint}.
   */
  protected paintWhenShown(): void {
    if (this.hostHidden) {
      this.owePaint();
      return;
    }
    this.paint();
  }

  /** Notes a change that is not drawn now, for {@link makeUpPaint}. */
  protected owePaint(): void {
    this.paintOwed = true;
  }

  /** Whether a change noted with {@link owePaint} still waits to be drawn. */
  protected get owesPaint(): boolean {
    return this.paintOwed;
  }

  /** Draws once what {@link paintWhenShown} noted, if anything: for when the element is shown again, or its paint is read. */
  protected makeUpPaint(): void {
    if (this.paintOwed) {
      this.painted();
      this.paint();
    }
  }

  /** The element is drawn as its controller stands: nothing noted waits. A `paint()` that `paintWhenShown` may put off calls it. */
  protected painted(): void {
    this.paintOwed = false;
  }

  /** The builder's own language for its words, not the form's. */
  public set textLocale(value: string | undefined) {
    if (this.words.locale !== value) {
      this.words.locale = value;
      this.onWordsChange();
    }
  }

  public get textLocale(): string | undefined {
    return this.words.locale;
  }

  /** A host's translations of the builder's words, by key; absent keys fall back to English. */
  public set textCatalog(value: BuilderTextCatalog | undefined) {
    if (this.words.catalog !== value) {
      this.words.catalog = value;
      this.onWordsChange();
    }
  }

  public get textCatalog(): BuilderTextCatalog | undefined {
    return this.words.catalog;
  }

  /** The builder's locale or catalog changed: the element draws its words again. */
  protected abstract onWordsChange(): void;
}
