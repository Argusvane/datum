/**
 * Try it and Print in the Journeys workspace: the journey on the page run on the canvas, over the
 * session maker the designer loads (`journey-preview.ts`, a chunk of its own, loaded ahead once a
 * journey is on the page), and the journey the form opens as run for a print by the same maker.
 * The Journey card leads the Try panel; its map, the designer's flow map read-only, is loaded when
 * Try it first runs a journey and kept in the card's slot ({@link TRY_MAP_SLOT}).
 *
 * The mode (`journey-builder-mode.ts`) holds one runner and reaches it through `tryIt`,
 * `printSession` and `previewRuntime`; the runner reads the mode through {@link JourneyTryHost}.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import type { RenderHostRuntime } from "../../render/web-component/form-renderer-element.js";
import { kernelJsonAnswers } from "../../core/state/submittable-fold.js";
import type { BuilderPrintSession, BuilderTrySession } from "../web-component/shell/builder-modes.js";
import type { JourneyMapLayout } from "../journey-map/journey-map-preferences.js";
import type {
  JourneyDesigner,
  JourneyMap,
  JourneyMapSubject,
  JourneyPreviewSession,
  JourneyPreviewSubject,
  JourneyTrySessionMaker
} from "./journey-designer.js";
import { JOURNEY_PAGE_TYPE, JOURNEY_PAGES_SLOT } from "./journey-mode-model.js";
import type { JourneyEntry } from "./journey-mode-entry.js";
import { formTranslationsOf } from "./journey-texts.js";
import type { JourneyBuilderModeOptions, JourneyPreviewRuntime } from "./journey-builder-mode-types.js";

/**
 * One Try it in the Journeys workspace: the session the canvas holds, over the
 * journey once its chunk is in (`journey`) and over the canvas's own preview until then.
 */
export interface JourneyTryRun extends BuilderTrySession {
  readonly journey: JourneyPreviewSession | undefined;
  /** The Try panel was drawn: the Journey card's map goes into its kept slot. */
  drawn(panel: HTMLElement): void;
  /** The journey or the form it reads changed: the card's map draws again, once this change is done (`subject` absent: the form changed). */
  refreshMap(subject?: JourneyMapSubject, live?: boolean): void;
  /** The journey is on its way: the chunk is loading, or the designer building. */
  readonly pending: boolean;
  /** Runs the journey now on the page: started once it is built, shown afresh when its designer was built again. */
  follow(): void;
  /** The journey's page id for the node the preview runs a page under (Record, Assert this); `undefined` for no page node. */
  pageIdOf(runtimePageId: string): string | undefined;
}

/** The page nodes of the journey a Try it runs, in order. */
function tryPageNodes(subject: JourneyPreviewSubject): ComponentNode[] {
  return (subject.tree().children?.[JOURNEY_PAGES_SLOT] ?? []).filter((node) => node.type === JOURNEY_PAGE_TYPE);
}

/** A page node's id as the journey is written (its `pageId`, else the id it was last written as, else its node id), never the node id the preview runs it under. */
function tryPageIdOf(subject: JourneyPreviewSubject, node: ComponentNode): string {
  const own = (node.configuration as { pageId?: unknown } | undefined)?.pageId;
  return typeof own === "string" && own.trim() !== "" ? own : (subject.pageIds.get(node.id) ?? node.id);
}

/** The shell's canvas panel, as Try it reaches it: duck-typed, its module being the shell's. */
export type TryCanvas = HTMLElement & {
  previewing?: boolean;
  /** The selection bar's actions on the selected node, the Delete's confirmation included (the command palette's way in). */
  runAction?(action: "up" | "down" | "move" | "duplicate" | "logic" | "delete"): void;
  tryRefresh?(): void;
  previewRoot?(): ShadowRoot | undefined;
  previewRuntime?(): RenderHostRuntime | undefined;
};

/**
 * What stands in for the Journey card while the try session's chunk is still coming: a line, not
 * a card, since the panel's card markup is the lazy chunks' alone (`check-bundles`).
 */
export const TRY_LOADING_CARD = `<p class="try-note" role="status" data-try-journey-loading>Starting the journey…</p>`;

/** The Journey card's node the map stands in (`journey-preview.ts` writes it, the Try panel keeps it): empty in the markup, filled by the mode. */
export const TRY_MAP_SLOT = "data-try-journey-map";

/** What the runner reads of the mode it runs for. */
export interface JourneyTryHost {
  readonly options: Pick<JourneyBuilderModeOptions, "form" | "previewRuntime" | "translations" | "onError">;
  /** The designer, once its chunk is in. */
  designer(): JourneyDesigner | undefined;
  /** The designer, loaded (and the page-only fields with it) if it is not yet. */
  ensureDesigner(): Promise<JourneyDesigner>;
  disposed(): boolean;
  /** The journey on the page, when its designer is built: what Try it runs. */
  builtEntry(): JourneyEntry | undefined;
  /** The shell's canvas panel, while the mode is on the page. */
  canvas(): TryCanvas | undefined;
  /** The flow map's layout, which the Journey card's map starts in. */
  mapLayout(): JourneyMapLayout;
  /** A layout chosen on the Journey card's map: the workspace's map follows it, and it is remembered. */
  chooseMapLayout(layout: JourneyMapLayout): void;
  /** What a print runs: the journey the form opens as, its designer built for it if it was not. */
  printSubject(designer: JourneyDesigner): JourneyPreviewSubject | undefined;
}

/** Try it's run in the Journeys workspace and the maker it and Print share. */
export class JourneyTryRunner {
  /** What makes the journey Try it runs, once its chunk is in; `load` while it is coming. */
  private maker: JourneyTrySessionMaker | undefined;
  private load: Promise<JourneyTrySessionMaker> | undefined;
  /** The journey the chunk was last loaded ahead for: once per journey put on the page. */
  private warmed: string | undefined;
  /** Cancels the wait for an idle moment before the chunk loads ahead ({@link warm}), while one is set. */
  private warmCancel: (() => void) | undefined;
  /** Try it's run while it is on in the Journeys workspace: the canvas holds it as its session. */
  private running: JourneyTryRun | undefined;

  private readonly host: JourneyTryHost;

  constructor(host: JourneyTryHost) {
    this.host = host;
  }

  /** Try it's run while it is on in the Journeys workspace. */
  public get run(): JourneyTryRun | undefined {
    return this.running;
  }

  /** The Journey card, or the line that stands in for it while the journey is on its way; empty with no run. */
  public cards(): string {
    const run = this.running;
    if (run?.journey) {
      return run.journey.card();
    }
    return run?.pending ? TRY_LOADING_CARD : "";
  }

  /**
   * What makes the journey Try it runs, once its chunk is in: the designer loads it (retried
   * after a failure), one load at a time. Rejects without a designer.
   */
  public prepare(): Promise<JourneyTrySessionMaker> {
    if (this.maker) {
      return Promise.resolve(this.maker);
    }
    if (this.load) {
      return this.load;
    }
    const designer = this.host.designer();
    if (!designer) {
      return Promise.reject(new Error("The Journeys designer is not loaded"));
    }
    const load = designer.prepareTry();
    this.load = load;
    load.then(
      (maker) => {
        if (this.load === load) {
          this.load = undefined;
          this.maker = maker;
        }
      },
      () => {
        if (this.load === load) {
          this.load = undefined;
        }
      }
    );
    return load;
  }

  /**
   * The chunk loaded ahead while a journey is on the page, once the page is idle, so Try it
   * (whose session the canvas makes at once) starts on the journey. Quiet: a failure here is
   * said by the Try it that meets it, which loads it again. Once per journey put on the page, so
   * a failed load is not tried again on every repaint.
   */
  public warm(journeyId: string): void {
    if (this.maker || this.load || this.warmed === journeyId || !this.host.designer()) {
      return;
    }
    this.warmed = journeyId;
    // One wait at a time: the chunk is the same whichever journey asked for it.
    this.warmCancel?.();
    const run = (): void => {
      this.warmCancel = undefined;
      if (!this.host.disposed()) {
        this.prepare().catch(() => undefined);
      }
    };
    const page = globalThis as {
      requestIdleCallback?: (callback: () => void) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof page.requestIdleCallback === "function") {
      const handle = page.requestIdleCallback(run);
      this.warmCancel = () => page.cancelIdleCallback?.(handle);
    } else {
      const timer = setTimeout(run, 0);
      this.warmCancel = () => clearTimeout(timer);
    }
  }

  /** The Try panel redrawn and the session's runtime put on the canvas's renderer: the journey moved, restarted or arrived. */
  private refresh(): void {
    this.host.canvas()?.tryRefresh?.();
  }

  /** Ends Try it from the mode's side (Open this step, a chunk that did not load, another definition): the canvas hands the answers back and disposes the run. */
  public end(): void {
    const canvas = this.host.canvas();
    if (canvas?.previewing) {
      canvas.previewing = false;
    }
  }

  /**
   * Try it starts in the Journeys workspace: the journey on the page runs on the canvas, from
   * the canvas's answers (kernel JSON). Made at once, as the canvas asks. With the chunk not in
   * yet, the form runs over the canvas's own preview meanwhile, and the journey takes over when
   * it comes, started from that store, which holds what was typed in between. A chunk that
   * cannot load is said once and Try it ends, so the next Try it loads it again.
   */
  public start(answers: Record<string, unknown>): BuilderTrySession {
    this.running?.dispose();
    let journey: JourneyPreviewSession | undefined;
    let ended = false;
    /** The chunk's load this run waits on: one at a time, so a failure is said once. */
    let waiting = false;
    /** Set while the journey is first shown: the canvas is mid-paint and draws the panel itself. */
    let quiet = false;
    /** The page node Show me asked for before the journey was in. */
    let wantedPage: string | undefined;
    const plain = (): RenderHostRuntime | undefined => this.host.canvas()?.previewRuntime?.();
    const plainAnswers = (): Record<string, unknown> => {
      const values = plain()?.state().values as Record<string, unknown> | undefined;
      return values ? kernelJsonAnswers(values) : answers;
    };
    // The journey on the page is read each time: a Try it pressed while the designer builds
    // starts once it is built, and a designer built again is followed, its typed answers kept.
    const follow = (late: boolean): void => {
      const subject = this.host.builtEntry()?.previewSubject;
      if (ended || !subject) {
        return;
      }
      if (journey) {
        if (journey.subject !== subject) {
          journey.show(subject);
          // The map draws the designer built now.
          mountMap(this.host.canvas()?.shadowRoot);
        }
        return;
      }
      const make = this.maker;
      if (!make) {
        if (!waiting) {
          waiting = true;
          this.prepare().then(
            () => {
              waiting = false;
              follow(true);
            },
            (error: unknown) => {
              waiting = false;
              if (!ended && !this.host.disposed()) {
                this.host.options.onError?.("The journey preview could not be loaded", error);
                this.end();
              }
            }
          );
        }
        return;
      }
      const previewRuntime = this.host.options.previewRuntime;
      // The canvas's store, read now (it holds what was typed while the chunk was coming): its
      // typed answers alone are replayed, a calculation or a default worked out again.
      journey = make({
        form: this.host.options.form,
        ...(previewRuntime ? { runtime: previewRuntime } : {}),
        translations: () => this.host.options.translations?.(),
        formTranslations: () => formTranslationsOf(this.host.options.form),
        seed: plainAnswers(),
        typed: plain()?.state().dirty,
        onUpdate: () => {
          if (!quiet && this.running === run) {
            this.refresh();
          }
        },
        // A move, an answer that changes the path, an edit of the journey: the map's marks follow.
        onPath: () => syncMap(),
        onError: (message, cause) => this.host.options.onError?.(message, cause)
      });
      quiet = !late;
      try {
        journey.show(subject);
      } finally {
        quiet = false;
      }
      loadMap();
      // A page Show me asked for while the journey was coming.
      if (wantedPage !== undefined && journey.runtime) {
        const nodeId = wantedPage;
        wantedPage = undefined;
        goTo(journey.runtime, nodeId);
      }
    };
    /** Show me's move to a page of the path: at once and without hooks, as an error's move is (the runtime's own `"error"` direction). */
    const goTo = (runtime: JourneyPreviewRuntime, nodeId: string): void => {
      if (runtime.journeyView()?.pageId === nodeId || !runtime.goToPage) {
        return;
      }
      void runtime.goToPage(nodeId, { direction: "error" }).catch(() => undefined);
    };
    // The map in the Journey card: the real map, read-only, in the
    // card's kept slot, loaded when Try it first runs a journey (the map chunk is the designer's
    // to load, and Try it's own chunk imports none of it). The path it marks is the session's:
    // the step the person is on and the ways taken, set again on every move and every change.
    let map: JourneyMap | undefined;
    let mapLoading = false;
    const syncMap = (): void => {
      map?.setState(journey?.mapState());
    };
    /** The map into the card's slot (once), styled in the slot's root, drawn for the journey on the page, marked. */
    const mountMap = (within: ParentNode | null | undefined): void => {
      const slot = within?.querySelector<HTMLElement>(`[${TRY_MAP_SLOT}]`);
      const subject = this.host.builtEntry()?.mapSubject;
      if (!map || !slot || !subject) {
        return;
      }
      if (map.element.parentElement !== slot) {
        slot.append(map.element);
      }
      map.stylesInto(slot.getRootNode() as ShadowRoot | Document);
      if (!map.visible || map.subject !== subject) {
        map.show(subject);
      }
      syncMap();
    };
    const loadMap = (): void => {
      const designer = this.host.designer();
      // No page to put a map on (a server-side or headless run): the card is the same without it.
      if (map || mapLoading || ended || !journey || !designer || typeof document === "undefined") {
        return;
      }
      mapLoading = true;
      designer
        .createMap({
          layout: this.host.mapLayout(),
          readOnly: true,
          // The picture and its counts line only: the card's window has no room for
          // the direction and zoom buttons; the slot scrolls, and the map keeps the current step in view.
          controls: false,
          // The map's own stage is the card's window: it scrolls below the counts line, which stays
          // above it rather than over the steps; the map measures and scrolls within it alone.
          scroller: (element) => element.querySelector<HTMLElement>("[data-map-stage]"),
          onLayout: (layout) => this.host.chooseMapLayout(layout),
          onError: (message, cause) => this.host.options.onError?.(message, cause)
        })
        .then(
          (made) => {
            mapLoading = false;
            if (ended || this.host.disposed()) {
              made.dispose();
              return;
            }
            map = made;
            mountMap(this.host.canvas()?.shadowRoot);
          },
          (error: unknown) => {
            // Said once; the card is the same without its map, and the next Try it loads it again.
            mapLoading = false;
            if (!ended && !this.host.disposed()) {
              this.host.options.onError?.("The journey map could not be loaded", error);
            }
          }
        );
    };
    /** The journey, once it is in: what Submit and the checks wait for when pressed while it loads. */
    const started = async (): Promise<JourneyPreviewSession | undefined> => {
      if (!journey && !ended) {
        await this.prepare().catch(() => undefined);
      }
      return journey;
    };
    const run: JourneyTryRun = {
      get journey() {
        return journey;
      },
      get pending() {
        return !journey && !ended;
      },
      get runtime() {
        return (journey?.runtime ?? plain()) as RenderHostRuntime;
      },
      answers: () => (journey?.runtime ? journey.answers() : plainAnswers()),
      // No journey to check it against (it could not load, or the run ended): no verdict.
      submit: async () => (await started())?.submit() ?? { problems: [], unjudged: true as const },
      check: async () => (await started())?.check() ?? [],
      refresh: () => journey?.refresh(),
      restart: () => journey?.restart(),
      // Show me: the page a test's step is on, by the journey's page id; the preview runs it under its node.
      showPage: (pageId) => {
        const subject = this.host.builtEntry()?.previewSubject;
        if (!subject) {
          return;
        }
        if (journey && journey.subject !== subject) {
          journey.show(subject);
        }
        const nodeId = tryPageNodes(subject).find((node) => tryPageIdOf(subject, node) === pageId)?.id;
        if (nodeId === undefined) {
          return;
        }
        const runtime = journey?.runtime;
        if (!runtime) {
          // The journey is still on its way: it goes there once it is shown.
          wantedPage = nodeId;
          return;
        }
        goTo(runtime, nodeId);
      },
      // Record and Assert this name a page as a test does: the node the preview runs it under, read back as its page id.
      pageIdOf: (runtimePageId: string) => {
        const subject = journey?.subject ?? this.host.builtEntry()?.previewSubject;
        const node = subject ? tryPageNodes(subject).find((candidate) => candidate.id === runtimePageId) : undefined;
        return subject && node ? tryPageIdOf(subject, node) : undefined;
      },
      // An agent's way in: the journey once it runs (what Submit and the
      // checks wait for), and a page's node from its page id, the lookup Show me makes.
      ready: () => started().then(() => undefined),
      nodeIdOf: (pageId: string) => {
        const subject = journey?.subject ?? this.host.builtEntry()?.previewSubject;
        return subject ? tryPageNodes(subject).find((node) => tryPageIdOf(subject, node) === pageId)?.id : undefined;
      },
      follow: () => follow(true),
      drawn: (panel) => mountMap(panel),
      refreshMap: (changed, live) => {
        map?.refresh(changed, live);
        // The runtime's routes may have moved with the edit: the marks are the new path's.
        syncMap();
      },
      dispose: () => {
        ended = true;
        map?.dispose();
        map = undefined;
        journey?.dispose();
        journey = undefined;
        if (this.running === run) {
          this.running = undefined;
        }
      }
    };
    this.running = run;
    follow(false);
    return run;
  }

  /**
   * The Print workspace's journey (BuilderMode.printSession): the journey the form opens as, run
   * by the same maker Try it's journey is (`prepare`) over the same subject, from `answers`
   * alone (every one replayed). Its own: Try it's run ({@link run}) is never read, ended or
   * replaced, and the canvas never hears of it. The designer and the subject are made for it when
   * the Journeys workspace has not been opened yet; nothing of the run reaches the definition.
   */
  public printSession(answers: Record<string, unknown>): BuilderPrintSession {
    let journey: JourneyPreviewSession | undefined;
    let ended = false;
    const start = async (): Promise<void> => {
      try {
        const designer = await this.host.ensureDesigner();
        const make = await this.prepare();
        const subject = ended || this.host.disposed() ? undefined : this.host.printSubject(designer);
        if (!subject) {
          return;
        }
        const previewRuntime = this.host.options.previewRuntime;
        journey = make({
          form: this.host.options.form,
          ...(previewRuntime ? { runtime: previewRuntime } : {}),
          translations: () => this.host.options.translations?.(),
          formTranslations: () => formTranslationsOf(this.host.options.form),
          seed: answers,
          onError: (message, cause) => this.host.options.onError?.(message, cause)
        });
        journey.show(subject);
      } catch {
        // A designer or a chunk that will not load: the form prints whole.
        journey?.dispose();
        journey = undefined;
      }
    };
    const started = start();
    return {
      get runtime() {
        return ended ? undefined : (journey?.runtime as RenderHostRuntime | undefined);
      },
      ready: () => started,
      dispose: () => {
        ended = true;
        journey?.dispose();
        journey = undefined;
      }
    };
  }

  /** Drops the wait for an idle moment to load the chunk ahead, if one is set: no timer outlives the mode. */
  public cancelWarm(): void {
    this.warmCancel?.();
    this.warmCancel = undefined;
  }

  /** The mode is disposed of: the run ends, and a chunk still loading is dropped when it arrives. */
  public dispose(): void {
    this.running?.dispose();
    this.load = undefined;
  }
}
