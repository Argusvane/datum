/**
 * Try it on the canvas, apart from the canvas's drawing: the panel's chunk (loaded the first time,
 * with Try again after a failed load), a mode's session while Try it runs one, a test's step shown
 * on the canvas (Show me) and the recording the Tests panel makes. The canvas keeps its public Try
 * it seams and calls these, handing itself over as a {@link CanvasInternals}; the state they keep
 * is the canvas's.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderTrySession } from "../builder-modes.js";
import { setRootStyles } from "../../../render/web-component/root-styles.js";
import { BuilderPreviewRuntime } from "../../preview/builder-preview-runtime.js";
// A type only: a value import from under form-tests/ would put the Tests chunk in the entry.
import type { CanvasScenarioShowing, TestsRecordListener, TestsShowingGivens } from "../../form-tests/tests-model.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import { FormEventType } from "../../../core/events/event-types.js";
import type { TryItController } from "../try-it-types.js";
import { esc } from "../builder-shared.js";
import { kernelJsonAnswers } from "../../../core/state/submittable-fold.js";
import { buildValuePaths } from "../../../core/tree/data-scope.js";
import type { CanvasTryForm, DatumBuilderCanvasElement } from "./canvas-element.js";
import type { CanvasInternals } from "./canvas-shared.js";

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

/**
 * Makes the Try it controller once the chunk is in: the first Try it loads it, a
 * failed load is reported in the panel with Try again. Resolves to `undefined` when the load failed.
 */
export function startTry(canvas: CanvasInternals): Promise<TryItController | undefined> {
  if (canvas.tryIt) {
    return Promise.resolve(canvas.tryIt);
  }
  if (!canvas.tryLoading) {
    const loading: Promise<TryItController | undefined> = loadTryIt().then(
      (module) => {
        if (canvas.tryLoading === loading) {
          canvas.tryLoading = undefined;
        }
        canvas.tryLoadFailed = false;
        try {
          canvas.tryIt ??= module.createTryIt({
            canvas,
            root: () => canvas.root,
            // The canvas's own, whose locale the bar and the chrome's switcher drive.
            controller: () => canvas.ctrl,
            preview: () => canvas.preview,
            builderMode: () => tryingForm(canvas)?.mode,
            workspace: () => tryingForm(canvas)?.workspace ?? "form",
            session: () => canvas.trySession,
            words: () => canvas.words,
            pdfMode: () => canvas.tryPdfModeValue?.(),
            renderer: () => canvas.rendererEl,
            trySettings: () => trySettingsSource(canvas),
            serverChecks: () => canvas.serverChecksValue,
            pdf: () => canvas.tryPdfValue,
            mode: () => canvas.tryMode,
            showing: () => canvas.showingValue,
            stopShowing: () => endShowing(canvas),
            showingUnapplied: () => canvas.showingGivens?.unapplied,
            recording: () => canvas.recordingListener,
            stopRecording: () => endRecording(canvas),
            setMode: (mode) => {
              canvas.tryMode = mode;
              if (canvas.ctrl) {
                canvas.syncCanvasChrome(canvas.ctrl);
              }
            }
          });
          canvas.tryCss = module.TRY_PANEL_STYLES;
          renderTryPanel(canvas);
          if (canvas.tryRetried) {
            canvas.tryRetried = false;
            focusTryPanel(canvas);
          }
          return canvas.tryIt;
        } catch (cause) {
          canvas.tryIt = undefined;
          return tryLoadFailedWith(canvas, loading, cause);
        }
      },
      (cause: unknown) => tryLoadFailedWith(canvas, loading, cause)
    );
    canvas.tryLoading = loading;
  }
  return canvas.tryLoading;
}

/** The Try it chunk did not load (or could not be made): the panel says so with Try again, and the host hears it. */
function tryLoadFailedWith(
  canvas: CanvasInternals,
  loading: Promise<TryItController | undefined>,
  cause: unknown
): undefined {
  if (canvas.tryLoading === loading) {
    canvas.tryLoading = undefined;
  }
  canvas.tryLoadFailed = true;
  renderTryPanel(canvas);
  canvas.dispatchEvent(
    new CustomEvent("datum-error", {
      bubbles: true,
      composed: true,
      detail: { code: "file.unavailable", message: canvas.words.text("canvas.tryLoadFailed"), cause }
    })
  );
  return undefined;
}

/** The results sheet's grabber in step with the shell: its height and words ride on attributes of this element. */
function syncTryGrab(canvas: CanvasInternals, panel: HTMLElement): void {
  const grab = panel.querySelector<HTMLElement>("[data-try-grab]");
  if (!grab) {
    return;
  }
  const tall = canvas.hasAttribute("data-results-tall");
  grab.setAttribute("aria-expanded", String(tall));
  const label = canvas.getAttribute(tall ? "data-grab-label-tall" : "data-grab-label");
  if (label) {
    grab.setAttribute("aria-label", label);
  }
}

/** The chunk's styles, appended to the shadow root once (the canvas's own sheet carries only the panel's place). */
function ensureTryStyles(canvas: CanvasInternals): void {
  if (canvas.tryCss !== undefined) {
    setRootStyles(canvas.root, "try", canvas.tryCss);
  }
}

/** After Try again, focus follows the panel: the sheet's title on a phone, else the first control. */
function focusTryPanel(canvas: CanvasInternals): void {
  const panel = canvas.root.querySelector<HTMLElement>("[data-try-panel]");
  if (!panel || panel.hidden) {
    return;
  }
  const target = canvas.hasAttribute("data-phone")
    ? panel.querySelector<HTMLElement>("[data-try-sheet-title]")
    : panel.querySelector<HTMLElement>("[data-try-mode], [data-try-print]");
  target?.focus();
}

/**
 * Draws the Try it panel: the chunk's cards once it is in; until then a note ("Starting Try
 * it…", the journey map's shape), or after a failed load the failure with Try again.
 */
export function renderTryPanel(canvas: CanvasInternals): void {
  const panel = canvas.root?.querySelector<HTMLElement>("[data-try-panel]");
  if (!panel || panel.hidden) {
    return;
  }
  if (canvas.tryIt) {
    ensureTryStyles(canvas);
    canvas.tryIt.render();
    return;
  }
  // A phone's Results sheet has its head (title, close) from the first draw, as the chunk draws it.
  const head = `<div class="try-sheet-head"><h2 class="try-sheet-title" tabindex="-1" data-try-sheet-title>${esc(canvas.words.text("canvas.tryIt"))}</h2><button type="button" class="try-grab" data-try-grab aria-expanded="false" aria-label="${esc(canvas.words.text("shell.sheet.grab"))}"></button><button type="button" class="try-close" data-try-close aria-label="${esc(canvas.words.text("canvas.tryClose"))}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>`;
  if (canvas.tryLoadFailed) {
    panel.innerHTML = `${head}<div class="try-load" data-try-load="failed" role="alert"><p class="try-load-text">${esc(canvas.words.text("canvas.tryLoadFailed"))}</p><button type="button" class="btn" data-try-load-retry>${esc(canvas.words.text("canvas.tryAgain"))}</button></div>`;
    syncTryGrab(canvas, panel);
    return;
  }
  if (!panel.querySelector('[data-try-load="loading"]')) {
    panel.innerHTML = `${head}<p class="try-load" data-try-load="loading" role="status" tabindex="-1">${esc(canvas.words.text("canvas.tryStarting"))}</p>`;
    syncTryGrab(canvas, panel);
  }
  void startTry(canvas);
}

/** The controller whose Submitting in Try it settings apply: the form's, else the canvas's own. */
function trySettingsSource(canvas: CanvasInternals): BuilderController | undefined {
  return canvas.trySettingsControllerValue ?? canvas.ctrl;
}

export function onTryClick(canvas: CanvasInternals, path: HTMLElement[]): void {
  if (path.some((el) => el?.dataset?.tryLoadRetry !== undefined)) {
    canvas.tryLoadFailed = false;
    canvas.tryRetried = true;
    renderTryPanel(canvas);
    canvas.root.querySelector<HTMLElement>('[data-try-load="loading"]')?.focus();
    return;
  }
  canvas.tryIt?.click(path);
}

/** The canvas's {@link DatumBuilderCanvasElement.tryRefresh}. */
export function tryRefresh(canvas: CanvasInternals): void {
  const session = canvas.trySession;
  if (session && canvas.rendererEl && tryingForm(canvas) && canvas.rendererEl.runtime !== session.runtime) {
    canvas.rendererEl.runtime = session.runtime;
  }
  if (session) {
    watchSession(canvas, session);
  }
  // A recording follows the runtime tried (a journey's arriving over the preview), whether or not the panel is on show.
  if (canvas.recordingListener) {
    canvas.tryIt?.recordingChanged();
  }
  renderTryPanel(canvas);
}

/** The canvas's {@link DatumBuilderCanvasElement.clearTriedAnswers}. */
export function clearTriedAnswers(canvas: CanvasInternals): void {
  if (canvas.tryIt) {
    canvas.tryIt.clearAnswers();
    return;
  }
  endRecording(canvas);
  canvas.preview?.clearValues();
  canvas.trySession?.restart();
}

/**
 * The Try it controller for an agent's check or Submit: never with the `try-it` feature off (the
 * host left the chunk out), and only while the Try panel is on show once the chunk is
 * in, the rule the person's Submit queued on the load follows (`datum-form-action`): the person
 * may press Back to editing while it comes, and nothing then runs against the editing canvas.
 *
 * @internal
 */
export async function agentTryIt(canvas: CanvasInternals, what: "check" | "Submit"): Promise<TryItController> {
  if (!canvas.canvasFeaturesValue.tryIt) {
    throw new Error("Try it is off on this builder.");
  }
  const tryIt = await startTry(canvas);
  if (!tryIt) {
    throw new Error("The Try it panel could not be loaded.");
  }
  const panel = canvas.root?.querySelector<HTMLElement>("[data-try-panel]");
  if (!canvas.previewingValue || !panel || panel.hidden) {
    throw new Error(`Try it is not on, or ended before the ${what} ran.`);
  }
  return tryIt;
}

/** The canvas's {@link DatumBuilderCanvasElement.tryChunkState}. */
export function tryChunkState(canvas: CanvasInternals): "ready" | "loading" | "failed" | "off" {
  if (!canvas.canvasFeaturesValue.tryIt) {
    return "off";
  }
  if (canvas.tryIt) {
    return "ready";
  }
  if (canvas.tryLoading) {
    return "loading";
  }
  return canvas.tryLoadFailed ? "failed" : "ready";
}

// --- Show me ----------------------------------------------------------

/** The canvas's {@link DatumBuilderCanvasElement.showScenario}. */
export function showScenario(canvas: CanvasInternals, showing: CanvasScenarioShowing | undefined): void {
  if (showing === undefined) {
    canvas.showingValue = undefined;
    canvas.showingRoot = undefined;
    restoreShowingGivens(canvas);
    canvas.tryIt?.showingChanged();
    return;
  }
  // Held before Try it starts, so the shell's canvas-preview-change handler can read why it starts.
  canvas.showingValue = showing;
  canvas.showingRoot = undefined;
  if (!canvas.previewingValue) {
    canvas.previewing = true;
  }
  if (canvas.showingValue !== showing) {
    // Ended while Try it started (a listener of canvas-preview-change stopped it): nothing to show.
    return;
  }
  // Clear answers' own seam, so the checks, the last submit and a session go as they do there.
  canvas.clearTriedAnswers();
  // The scenario's givens the canvas has a seam for, for as long as it is shown.
  applyShowingGivens(canvas, showing.givens);
  const preview = canvas.preview;
  if (preview) {
    // A mode's session (a journey) runs the form its own way: the answers go where it reads them.
    const target = canvas.trySession?.runtime ?? preview;
    seedShowingRows(target, showing.rows);
    const settable = showingKeys(target.formRoot());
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
    canvas.showingRoot = preview.formRoot();
    // The journeys canvas goes to the page the step is on; the Form canvas names it in the bar.
    const pageId = (showing as CanvasScenarioShowing & { pageId?: unknown }).pageId;
    const page = typeof pageId === "string" && pageId !== "" ? pageId : showing.page;
    if (page !== undefined && canvas.trySession?.showPage) {
      try {
        canvas.trySession.showPage(page);
      } catch (error) {
        console.warn("datum-builder: the journey could not go to the page shown.", error);
      }
    }
  }
  canvas.tryIt?.answersChanged();
  canvas.tryRefresh();
  // The bar follows even where the panel is not on show (renderTryPanel draws nothing then).
  canvas.tryIt?.showingChanged();
}

/**
 * Gives each collection as many rows as the scenario had at the step, before the answers go in:
 * a row added with nothing typed has no key in the values, and would not be drawn otherwise
 *. Rows past the count (the form's starting rows) are left; a collection the preview
 * cannot add to (no Add, at its maximum, not a collection here) keeps what it has.
 */
function seedShowingRows(
  preview: BuilderPreviewRuntime | BuilderTrySession["runtime"],
  rows: Record<string, number> | undefined
): void {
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
function showingKeys(root: ComponentNode): (key: string) => boolean {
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
export function endShowing(canvas: CanvasInternals): void {
  const showing = canvas.showingValue;
  if (!showing) {
    return;
  }
  canvas.showingValue = undefined;
  canvas.showingRoot = undefined;
  restoreShowingGivens(canvas);
  canvas.tryIt?.showingChanged();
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
export function followShowingRoot(canvas: CanvasInternals, otherTree: boolean): void {
  const preview = canvas.preview;
  if (!canvas.showingValue || !preview) {
    return;
  }
  const root = preview.formRoot();
  if (canvas.showingRoot === undefined || otherTree) {
    canvas.showingRoot = root;
    return;
  }
  if (root !== canvas.showingRoot) {
    // Inside a paint: the givens go back once it is done, since putting a list back paints again.
    canvas.givensLater = true;
    try {
      endShowing(canvas);
    } finally {
      canvas.givensLater = false;
    }
  }
}

/**
 * Gives the runtimes drawn the host values of Try it's Settings: the canvas's preview, and a
 * mode's session runtime when it takes them (`FormRuntime.setHostContext`; one that does not is
 * left as it is). Each only when its own values differ, so a paint that moved nothing computes
 * nothing again.
 */
export function applyTryHostContext(canvas: CanvasInternals, preview: BuilderPreviewRuntime): void {
  // A showing's own `given host` stands in for Try it's values while it is shown.
  const context = canvas.showingGivens?.hostContext ?? trySettingsSource(canvas)?.tryHostContext();
  preview.setHostContext(context);
  const runtime = canvas.trySession?.runtime as
    | {
        setHostContext?(context: Record<string, unknown> | undefined): void;
        hostContext?(): Record<string, unknown> | undefined;
      }
    | undefined;
  if (runtime?.setHostContext && JSON.stringify(runtime.hostContext?.() ?? null) !== JSON.stringify(context ?? null)) {
    runtime.setHostContext(context);
  }
}

/**
 * Applies a showing's givens where the canvas has a seam: `given options
 * for` as the controller's simulated list for the field's data source, `given locale` as the
 * preview's language, `given today` as the preview's day, `given host` as the host values the
 * rules read (the preview's and a mode's session runtime's, in place of Try it's Settings'
 * while it is shown); each put back when the showing goes. A day or a language has no seam in a
 * mode's session, which runs its own runtime (named in the bar). A step of the same scenario
 * keeps them as applied.
 */
function applyShowingGivens(canvas: CanvasInternals, givens: TestsShowingGivens | undefined): void {
  const key = JSON.stringify(givens ?? null);
  if (canvas.showingGivens?.key === key) {
    return;
  }
  restoreShowingGivens(canvas);
  if (givens === undefined) {
    return;
  }
  const applied: NonNullable<typeof canvas.showingGivens> = { key, unapplied: [], restores: [] };
  // Held first: a list's change paints at once, and that paint reads the language to show.
  canvas.showingGivens = applied;
  const preview = canvas.preview;
  const session = canvas.trySession;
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
      applyTryHostContext(canvas, preview);
    }
    // Put back by the same seam once the showing is no longer held: Try it's own values return.
    applied.restores.push(() => {
      const current = canvas.preview;
      if (current) {
        applyTryHostContext(canvas, current);
      }
    });
  }
  const lists = Object.entries(givens.options ?? {});
  if (lists.length > 0) {
    const controller = canvas.sheetController();
    const sources = controller ? showingSourceIds(controller.snapshot()) : new Map<string, string>();
    let missed = false;
    for (const [path, items] of lists) {
      const sourceId = sources.get(path);
      if (!controller || sourceId === undefined) {
        missed = true;
        continue;
      }
      const prior = controller.simulatedDataSources().get(sourceId);
      applied.restores.push(() =>
        controller.setSimulatedDataSource(sourceId, prior ? prior.map((item) => ({ ...item })) : undefined)
      );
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
      applied.restores.push(() => canvas.preview?.setLocale(canvas.ctrl?.currentLocale() ?? givens.locale!));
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
function restoreShowingGivens(canvas: CanvasInternals): void {
  const applied = canvas.showingGivens;
  if (!applied) {
    return;
  }
  canvas.showingGivens = undefined;
  const restore = (): void => {
    for (const undo of applied.restores.reverse()) {
      try {
        undo();
      } catch (error) {
        console.warn("datum-builder: a scenario's given could not be put back.", error);
      }
    }
  };
  if (canvas.givensLater) {
    queueMicrotask(restore);
  } else {
    restore();
  }
}

// --- Record -----------------------------------------------------------

/** The canvas's {@link DatumBuilderCanvasElement.recordTry}. */
export function recordTry(canvas: CanvasInternals, listener: TestsRecordListener): () => void {
  endRecording(canvas);
  canvas.recordingListener = listener;
  if (!canvas.previewingValue) {
    canvas.previewing = true;
  }
  if (canvas.recordingListener !== listener) {
    // Ended while Try it started.
    return () => undefined;
  }
  if (canvas.tryIt) {
    canvas.tryIt.recordingChanged();
  } else if (canvas.canvasFeaturesValue.tryIt) {
    // The chunk turns events into lines: it is fetched now even where the panel is not on show.
    // Its arrival is said (`ready`), so the panel takes the form as it was before the first
    // step, and Assert this can tell what that step moved.
    void startTry(canvas).then((tryIt) => {
      tryIt?.recordingChanged();
      if (tryIt && canvas.recordingListener === listener) {
        canvas.dispatchEvent(
          new CustomEvent<{ recording: boolean; ready: boolean }>("canvas-record-change", {
            detail: { recording: true, ready: true },
            bubbles: true,
            composed: true
          })
        );
      }
    });
  }
  canvas.dispatchEvent(
    new CustomEvent<{ recording: boolean }>("canvas-record-change", {
      detail: { recording: true },
      bubbles: true,
      composed: true
    })
  );
  return () => {
    if (canvas.recordingListener === listener) {
      endRecording(canvas);
    }
  };
}

/** Ends the recording, what the chunk held back sent to its listener first, and says so. */
export function endRecording(canvas: CanvasInternals): void {
  if (!canvas.recordingListener) {
    return;
  }
  canvas.recordingListener = undefined;
  canvas.tryIt?.recordingChanged();
  canvas.dispatchEvent(
    new CustomEvent<{ recording: boolean }>("canvas-record-change", {
      detail: { recording: false },
      bubbles: true,
      composed: true
    })
  );
}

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
export function syncTryDay(canvas: CanvasInternals, preview: BuilderPreviewRuntime): void {
  if (canvas.previewingValue && !canvas.trySession) {
    if (canvas.tryDayUndo === undefined && preview.today() === "") {
      const day = authorCalendarDay(new Date());
      preview.setToday(day);
      canvas.tryDayUndo = () => {
        if (preview.today() === day) {
          preview.setToday(undefined);
        }
      };
    }
    return;
  }
  const giveBack = canvas.tryDayUndo;
  canvas.tryDayUndo = undefined;
  giveBack?.();
}

/** The Try panel follows the answers typed into a session's runtime, as it does the preview's. */
export function watchSession(canvas: CanvasInternals, session: BuilderTrySession): void {
  if (canvas.sessionWatch?.runtime === session.runtime) {
    return;
  }
  canvas.sessionWatch?.stop();
  const stop = session.runtime
    .events()
    .subscribe(FormEventType.COMPONENT_CHANGED, () => canvas.tryIt?.answersChanged());
  canvas.sessionWatch = { runtime: session.runtime, stop };
}

/**
 * Ends a mode's session: its form answers, raw as its store holds them
 * (the journey's own "@" keys aside), replace the canvas's, so Form and PDF see what was tried
 * and an answer cleared there stays cleared; then it is disposed.
 */
export function endTrySession(canvas: CanvasInternals): void {
  const session = canvas.trySession;
  canvas.sessionWatch?.stop();
  canvas.sessionWatch = undefined;
  if (!session) {
    return;
  }
  canvas.trySession = undefined;
  const preview = canvas.preview;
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
export function tryingForm(canvas: CanvasInternals): CanvasTryForm | undefined {
  return canvas.previewingValue ? canvas.tryFormValue : undefined;
}
