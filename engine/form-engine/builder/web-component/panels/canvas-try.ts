/**
 * Try it on the canvas, apart from the canvas's drawing: the panel's chunk (loaded the first time,
 * with Try again after a failed load), a mode's session while Try it runs one, a test's step shown
 * on the canvas (Show me) and the recording the Tests panel makes. The canvas keeps its public Try
 * it seams and holds one of these; what it reads of the canvas is a {@link CanvasTryHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderMode, BuilderTrySession } from "../builder-modes.js";
import { BuilderWords } from "../../logic/builder-texts.js";
import { setRootStyles } from "../../../render/web-component/root-styles.js";
import { DatumFormRendererElement } from "../../../render/web-component/form-renderer-element.js";
import { BuilderPreviewRuntime } from "../../preview/builder-preview-runtime.js";
// A type only: a value import from under form-tests/ would put the Tests chunk in the entry.
import type { CanvasScenarioShowing, TestsRecordListener, TestsShowingGivens } from "../../form-tests/tests-model.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import { FormEventType } from "../../../core/events/event-types.js";
import type {
  TryItController,
  TryItPdfSource,
  TryItServerChecksSource,
  TryShowingGiven
} from "../try-it-types.js";
import { esc } from "../builder-shared.js";
import { kernelJsonAnswers } from "../../../core/state/submittable-fold.js";
import { buildValuePaths } from "../../../core/tree/data-scope.js";
import type { CanvasTryForm, DatumBuilderCanvasElement } from "./canvas-element.js";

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

/**
 * The Try it chunk: the panel's markup and checks and the logic behind it, fetched the
 * first time the author tries the form. A rejected load is forgotten (the `retryingLoad` rule of
 * the journey designer), never kept with `??=`, so Try again asks the network again.
 */
type TryItModule = typeof import("../try-it.js");

let tryItLoad: Promise<TryItModule> | undefined;

function loadTryIt(): Promise<TryItModule> {
  if (!tryItLoad) {
    const next = import("../try-it.js");
    next.catch(() => {
      if (tryItLoad === next) {
        tryItLoad = undefined;
      }
    });
    tryItLoad = next;
  }
  return tryItLoad;
}
/** What Try it reads of the canvas it runs on; see {@link CanvasTry}. */
export interface CanvasTryHost {
  /** The canvas itself: what the chunk is handed, and the element events go out on. */
  readonly canvas: DatumBuilderCanvasElement;
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly preview: BuilderPreviewRuntime | undefined;
  readonly previewingValue: boolean;
  readonly canvasFeaturesValue: { readonly tryIt: boolean; readonly logic: boolean };
  readonly rendererEl: DatumFormRendererElement | undefined;
  readonly words: BuilderWords;
  sheetController(): BuilderController | undefined;
  syncCanvasChrome(controller: BuilderController): void;
}

/** Try it's state on one canvas, and what it does there; see the module's comment. */
export class CanvasTry {
  public constructor(private readonly host: CanvasTryHost) {}

  /** How the Try it panel shows the form; the panel's other state lives in the chunk. */
  public tryMode: "interactive" | "readonly" = "interactive";
  public serverChecksValue: TryItServerChecksSource | undefined;
  public tryPdfValue: TryItPdfSource | undefined;
  /** The Try it chunk's controller once the chunk is in, the load in flight, and whether the last load failed. */
  public tryIt: TryItController | undefined;
  private tryLoading: Promise<TryItController | undefined> | undefined;
  private tryLoadFailed = false;
  /** The chunk's CSS, kept so a rebuilt shadow root gets it again (see {@link ensureTryStyles}). */
  private tryCss: string | undefined;
  /** A Try again was pressed: focus moves to the panel's first control when the chunk arrives. */
  private tryRetried = false;
  public trySettingsControllerValue: BuilderController | undefined;
  /** Try it in a mode's workspace: what the shell says is tried there; see {@link tryForm}. */
  public tryFormValue: CanvasTryForm | undefined;
  /** The mode's session while Try it runs one (`BuilderModeTryIt.session`). */
  public trySession: BuilderTrySession | undefined;
  /** Whether the renderer was handed the form's data sources for a session's runtime, so they come off after. */
  public sessionSources = false;
  /** The session's runtime whose changes the Try panel follows, and the way to stop following. */
  private sessionWatch: { runtime: BuilderTrySession["runtime"]; stop: () => void } | undefined;
  /** The mode whose session would not start this Try it: said once, the shared preview tried instead. */
  public sessionFailedFor: BuilderMode | undefined;
  public tryPdfModeValue: (() => BuilderMode | undefined) | undefined;
  /** The zoom of a self-zooming surface (a template's page viewer) as Try it started over it, put back after. */
  public trySurfaceZoom: number | undefined;

  /**
   * Makes the Try it controller once the chunk is in: the first Try it loads it, a
   * failed load is reported in the panel with Try again. Resolves to `undefined` when the load failed.
   */
  public startTry(): Promise<TryItController | undefined> {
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
              canvas: this.host.canvas,
              root: () => this.host.root,
              // The canvas's own, whose locale the bar and the chrome's switcher drive.
              controller: () => this.host.ctrl,
              preview: () => this.host.preview,
              builderMode: () => this.tryingForm()?.mode,
              workspace: () => this.tryingForm()?.workspace ?? "form",
              session: () => this.trySession,
              words: () => this.host.words,
              pdfMode: () => this.tryPdfModeValue?.(),
              renderer: () => this.host.rendererEl,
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
                if (this.host.ctrl) {
                  this.host.syncCanvasChrome(this.host.ctrl);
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
    this.host.canvas.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.host.words.text("canvas.tryLoadFailed"), cause } }));
    return undefined;
  }

  /** The results sheet's grabber in step with the shell: its height and words ride on attributes of this element. */
  private syncTryGrab(panel: HTMLElement): void {
    const grab = panel.querySelector<HTMLElement>("[data-try-grab]");
    if (!grab) {
      return;
    }
    const tall = this.host.canvas.hasAttribute("data-results-tall");
    grab.setAttribute("aria-expanded", String(tall));
    const label = this.host.canvas.getAttribute(tall ? "data-grab-label-tall" : "data-grab-label");
    if (label) {
      grab.setAttribute("aria-label", label);
    }
  }

  /** The chunk's styles, appended to the shadow root once (the canvas's own sheet carries only the panel's place). */
  private ensureTryStyles(): void {
    if (this.tryCss !== undefined) {
      setRootStyles(this.host.root, "try", this.tryCss);
    }
  }

  /** After Try again, focus follows the panel: the sheet's title on a phone, else the first control. */
  private focusTryPanel(): void {
    const panel = this.host.root.querySelector<HTMLElement>("[data-try-panel]");
    if (!panel || panel.hidden) {
      return;
    }
    const target = this.host.canvas.hasAttribute("data-phone")
      ? panel.querySelector<HTMLElement>("[data-try-sheet-title]")
      : panel.querySelector<HTMLElement>("[data-try-mode], [data-try-print]");
    target?.focus();
  }

  /**
   * Draws the Try it panel: the chunk's cards once it is in; until then a note ("Starting Try
   * it…", the journey map's shape), or after a failed load the failure with Try again.
   */
  public renderTryPanel(): void {
    const panel = this.host.root?.querySelector<HTMLElement>("[data-try-panel]");
    if (!panel || panel.hidden) {
      return;
    }
    if (this.tryIt) {
      this.ensureTryStyles();
      this.tryIt.render();
      return;
    }
    // A phone's Results sheet has its head (title, close) from the first draw, as the chunk draws it.
    const head = `<div class="try-sheet-head"><h2 class="try-sheet-title" tabindex="-1" data-try-sheet-title>${esc(this.host.words.text("canvas.tryIt"))}</h2><button type="button" class="try-grab" data-try-grab aria-expanded="false" aria-label="${esc(this.host.words.text("shell.sheet.grab"))}"></button><button type="button" class="try-close" data-try-close aria-label="${esc(this.host.words.text("canvas.tryClose"))}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>`;
    if (this.tryLoadFailed) {
      panel.innerHTML = `${head}<div class="try-load" data-try-load="failed" role="alert"><p class="try-load-text">${esc(this.host.words.text("canvas.tryLoadFailed"))}</p><button type="button" class="btn" data-try-load-retry>${esc(this.host.words.text("canvas.tryAgain"))}</button></div>`;
      this.syncTryGrab(panel);
      return;
    }
    if (!panel.querySelector("[data-try-load=\"loading\"]")) {
      panel.innerHTML = `${head}<p class="try-load" data-try-load="loading" role="status" tabindex="-1">${esc(this.host.words.text("canvas.tryStarting"))}</p>`;
      this.syncTryGrab(panel);
    }
    void this.startTry();
  }

  /** The controller whose Submitting in Try it settings apply: the form's, else the canvas's own. */
  private trySettingsSource(): BuilderController | undefined {
    return this.trySettingsControllerValue ?? this.host.ctrl;
  }

  public onTryClick(path: HTMLElement[]): void {
    if (path.some((el) => el?.dataset?.tryLoadRetry !== undefined)) {
      this.tryLoadFailed = false;
      this.tryRetried = true;
      this.renderTryPanel();
      this.host.root.querySelector<HTMLElement>('[data-try-load="loading"]')?.focus();
      return;
    }
    this.tryIt?.click(path);
  }

  /** The canvas's {@link DatumBuilderCanvasElement.tryRefresh}. */
  public tryRefresh(): void {
    const session = this.trySession;
    if (session && this.host.rendererEl && this.tryingForm() && this.host.rendererEl.runtime !== session.runtime) {
      this.host.rendererEl.runtime = session.runtime;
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

  /** The canvas's {@link DatumBuilderCanvasElement.clearTriedAnswers}. */
  public clearTriedAnswers(): void {
    if (this.tryIt) {
      this.tryIt.clearAnswers();
      return;
    }
    this.endRecording();
    this.host.preview?.clearValues();
    this.trySession?.restart();
  }

  /**
   * The Try it controller for an agent's check or Submit: never with the `try-it` feature off (the
   * host left the chunk out), and only while the Try panel is on show once the chunk is
   * in, the rule the person's Submit queued on the load follows (`datum-form-action`): the person
   * may press Back to editing while it comes, and nothing then runs against the editing canvas.
   *
   * @internal
   */
  public async agentTryIt(what: "check" | "Submit"): Promise<TryItController> {
    if (!this.host.canvasFeaturesValue.tryIt) {
      throw new Error("Try it is off on this builder.");
    }
    const tryIt = await this.startTry();
    if (!tryIt) {
      throw new Error("The Try it panel could not be loaded.");
    }
    const panel = this.host.root?.querySelector<HTMLElement>("[data-try-panel]");
    if (!this.host.previewingValue || !panel || panel.hidden) {
      throw new Error(`Try it is not on, or ended before the ${what} ran.`);
    }
    return tryIt;
  }

  /** The canvas's {@link DatumBuilderCanvasElement.tryChunkState}. */
  public tryChunkState(): "ready" | "loading" | "failed" | "off" {
    if (!this.host.canvasFeaturesValue.tryIt) {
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
  public showingValue: CanvasScenarioShowing | undefined;
  /** The tree the showing was set on: an edit replaces it, and the state shown is then not what the test saw. */
  private showingRoot: ComponentNode | undefined;

  /** The canvas's {@link DatumBuilderCanvasElement.showScenario}. */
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
    if (!this.host.previewingValue) {
      this.host.canvas.previewing = true;
    }
    if (this.showingValue !== showing) {
      // Ended while Try it started (a listener of canvas-preview-change stopped it): nothing to show.
      return;
    }
    // Clear answers' own seam, so the checks, the last submit and a session go as they do there.
    this.host.canvas.clearTriedAnswers();
    // The scenario's givens the canvas has a seam for, for as long as it is shown.
    this.applyShowingGivens(showing.givens);
    const preview = this.host.preview;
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
    this.host.canvas.tryRefresh();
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
  public endShowing(): void {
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
  public followShowingRoot(otherTree: boolean): void {
    const preview = this.host.preview;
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
  public applyTryHostContext(preview: BuilderPreviewRuntime): void {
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
  public showingGivens: { key: string; unapplied: TryShowingGiven[]; locale?: string | undefined; hostContext?: Record<string, unknown> | undefined; restores: Array<() => void> } | undefined;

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
    const preview = this.host.preview;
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
        const current = this.host.preview;
        if (current) {
          this.applyTryHostContext(current);
        }
      });
    }
    const lists = Object.entries(givens.options ?? {});
    if (lists.length > 0) {
      const controller = this.host.sheetController();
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
        applied.restores.push(() => this.host.preview?.setLocale(this.host.ctrl?.currentLocale() ?? givens.locale!));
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
  public recordingListener: TestsRecordListener | undefined;

  /** The canvas's {@link DatumBuilderCanvasElement.recordTry}. */
  public recordTry(listener: TestsRecordListener): () => void {
    this.endRecording();
    this.recordingListener = listener;
    if (!this.host.previewingValue) {
      this.host.canvas.previewing = true;
    }
    if (this.recordingListener !== listener) {
      // Ended while Try it started.
      return () => undefined;
    }
    if (this.tryIt) {
      this.tryIt.recordingChanged();
    } else if (this.host.canvasFeaturesValue.tryIt) {
      // The chunk turns events into lines: it is fetched now even where the panel is not on show.
      // Its arrival is said (`ready`), so the panel takes the form as it was before the first
      // step, and Assert this can tell what that step moved.
      void this.startTry().then((tryIt) => {
        tryIt?.recordingChanged();
        if (tryIt && this.recordingListener === listener) {
          this.host.canvas.dispatchEvent(new CustomEvent<{ recording: boolean; ready: boolean }>("canvas-record-change", { detail: { recording: true, ready: true }, bubbles: true, composed: true }));
        }
      });
    }
    this.host.canvas.dispatchEvent(new CustomEvent<{ recording: boolean }>("canvas-record-change", { detail: { recording: true }, bubbles: true, composed: true }));
    return () => {
      if (this.recordingListener === listener) {
        this.endRecording();
      }
    };
  }

  /** Ends the recording, what the chunk held back sent to its listener first, and says so. */
  public endRecording(): void {
    if (!this.recordingListener) {
      return;
    }
    this.recordingListener = undefined;
    this.tryIt?.recordingChanged();
    this.host.canvas.dispatchEvent(new CustomEvent<{ recording: boolean }>("canvas-record-change", { detail: { recording: false }, bubbles: true, composed: true }));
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
  public syncTryDay(preview: BuilderPreviewRuntime): void {
    if (this.host.previewingValue && !this.trySession) {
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
  public watchSession(session: BuilderTrySession): void {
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
  public endTrySession(): void {
    const session = this.trySession;
    this.sessionWatch?.stop();
    this.sessionWatch = undefined;
    if (!session) {
      return;
    }
    this.trySession = undefined;
    const preview = this.host.preview;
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
  public tryingForm(): CanvasTryForm | undefined {
    return this.host.previewingValue ? this.tryFormValue : undefined;
  }

}
