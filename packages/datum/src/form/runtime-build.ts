/**
 * How `<datum-form>` builds the runtime its form runs on: what a build waits for (the journeys
 * runtime, for a form that has journeys), what goes across from the runtime it replaces, the order
 * things are put in place in, and what the calls made meanwhile and `ready` are told.
 */
import {
  NoopJourneyEngine,
  NoopJourneyRenderKit,
  duplicateComponentIds,
  readJourneys,
  type FormDefinition,
  type FormRuntime,
  type JourneyEngine,
  type JourneyRenderKit
} from "@argusvane/datum-engine";
import { ChunkLoadError } from "../chunk-load-error.js";
import type { DatumFormElement } from "../form-element.js";
import type { DatumFormReadyDetail } from "../form-element-types.js";
import { loadJourneyEngine, loadedJourneyEngine, type JourneyEngineBundle } from "../journey-engine-loader.js";
import { loadJourneyReview } from "../journey-review-loader.js";
import { createFormRuntime, type FormRuntimeConfig } from "../runtime-factory.js";
import { emit, reportError } from "../support.js";
import type { FormAlerts } from "./alerts.js";
import type { FormJourney } from "./journey.js";
import type { RuntimeReports } from "./runtime-reports.js";

/** The pair a form with no journeys is built with: nothing to load, so nothing is fetched. */
const NOOP_JOURNEY_BUNDLE: Pick<JourneyEngineBundle, "engine" | "renderKit"> = {
  engine: NoopJourneyEngine,
  renderKit: NoopJourneyRenderKit
};

/**
 * The journeys runtime for a form that runs one: the journeys chunk's engine and the kit
 * the definition's journeys need (`forDefinition`: with a Check answers page, the kit over that
 * page's chunk). A definition with such a page starts both fetches at once, and a form with none never asks for the second. Either chunk failing rejects the
 * build as a journeys chunk failure.
 */
function journeysBundle(definition: FormDefinition): Promise<Pick<JourneyEngineBundle, "engine" | "renderKit">> {
  const review = readJourneys(definition).some((journey) => journey.pages.some((page) => page.kind === "review"))
    ? loadJourneyReview()
    : undefined;
  return Promise.all([loadedJourneyEngine() ?? loadJourneyEngine(), review]).then(([journeys, check]) =>
    journeys.forDefinition(definition, check)
  );
}

/**
 * A form waiting for its runtime to be built: the calls a page makes meanwhile
 * (`nextPage`, `validate`, `submit`, ...) wait on `promise`. It resolves once a runtime is bound,
 * and they run then, in the order they were made; it rejects with why the runtime could not be
 * loaded, and they reject with that.
 */
interface BuildGate {
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function openBuildGate(): BuildGate {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // A failure no call waits on is told by the card and `datum-error`, never as an unhandled rejection.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

/** Starts the journeys runtime loading ahead of the build that needs it; a failure is the build's to report. */
export function prefetchJourneys(): void {
  loadJourneyEngine().catch(() => {});
}

/** What {@link FormBuild} reads of the element it serves. */
export interface FormBuildHost {
  /** The element: what a build says is dispatched on it. */
  element: Pick<DatumFormElement, "renderer"> & HTMLElement;
  /** The definition as it stands. */
  definition: () => FormDefinition | undefined;
  /** Whether the definition runs on the journeys runtime. */
  needsJourneys: () => boolean;
  /** What the settings, as they stand, build a runtime with. */
  config: () => FormRuntimeConfig;
  /** Whether another build is already asked for. */
  requested: () => boolean;
  /** Asks for a build. */
  request: () => void;
  /** Leaves a build to when the element is back on a page. */
  postpone: () => void;
  alerts: FormAlerts;
  reports: RuntimeReports;
  journey: FormJourney;
  /** Whether the page has assigned `values` since they were last applied. */
  valuesAssigned: () => boolean;
  applyValues: () => void;
  /** The runtime is made, and nothing is applied to it yet. */
  built: () => void;
  /** Its answers are in: the locale, the journey and the renderer's settings follow. */
  settle: () => void;
  /** The form is up and `datum-ready` has been heard. */
  landed: (runtime: FormRuntime) => void;
  prefetchSandbox: () => void;
}

/** The element's runtime: the one bound now, and the build that replaces it. */
export class FormBuild {
  /** The runtime bound now; while a build waits, the one it will replace. */
  public runtime: FormRuntime | undefined;
  /** Why the journeys runtime could not be loaded, while the form has no runtime because of it (its card is up). */
  public failure: Error | undefined;
  /** Every build takes a new one; a build that ends under an older one is dropped. */
  private token = 0;
  /** Open while a build is on its way: what the queueing methods wait on. */
  private gate: BuildGate | undefined;
  /** The definition the bound runtime was built for: answers carry across a rebuild only when it is still the current one. */
  private builtFor: FormDefinition | undefined;
  /** Set by {@link startFresh} until a build lands. */
  private fresh = false;
  /** Set by {@link startFresh} for a `reset()`, until the build it asks for lands. */
  private announceReset = false;
  /**
   * What `ready` hands out: one promise for "becoming ready", settled when a
   * build ends and kept until a new runtime request replaces a settled one. A superseded build
   * settles nothing; a failed one rejects it.
   */
  private readyState: (BuildGate & { settled: boolean }) | undefined;

  private readonly host: FormBuildHost;

  constructor(host: FormBuildHost) {
    this.host = host;
  }

  /** Whether a build is on its way. */
  public get building(): boolean {
    return this.gate !== undefined;
  }

  /**
   * The next build starts the form fresh, even for the very object it had: the page has put a
   * definition in place (assigned, read from `src`, or cleared). Any other rebuild is for the form
   * already on the page, and the answers typed so far go across it. With `announce` (a `reset()`),
   * that build tells the page the form was cleared, as one `datum-change`, since a build applies
   * the seed before anything listens.
   */
  public startFresh(announce = false): void {
    this.fresh = true;
    this.announceReset ||= announce;
  }

  /** The element's `ready`. */
  public get ready(): Promise<void> {
    this.readyState ??= { ...openBuildGate(), settled: false };
    return this.readyState.promise;
  }

  /** A build is asked for: a `ready` already settled is over, and the next to ask gets the promise for this one. */
  public renewReady(): void {
    if (this.readyState?.settled) {
      this.readyState = undefined;
    }
  }

  /** The build on its way is given up: the calls waiting on it are told `reason`. */
  public abandon(reason: Error): void {
    const { gate } = this;
    this.gate = undefined;
    gate?.reject(reason);
  }

  /** A build ended (`error` when it failed): settles what `ready` handed out, or will hand out. */
  public settleReady(error?: { error: unknown }): void {
    // A build is already requested (a listener's own assignment, or a new definition set in the
    // checkpoint where the old build failed): this outcome belongs to a build that is superseded,
    // and the one requested settles `ready`, once. Only "runtime" counts: a queued values or
    // locale update starts no build, so nothing would follow to settle it.
    if (this.host.requested()) {
      return;
    }
    // Reads the getter so a build nobody asked about yet still leaves its outcome to be asked for.
    void this.ready;
    const state = this.readyState!;
    if (state.settled) {
      return;
    }
    state.settled = true;
    if (error) {
      state.reject(error.error);
    } else {
      state.resolve();
    }
  }

  /**
   * Builds the runtime for the definition as it stands, one way for every form. The form is building from here until the build lands: the form it replaces (if
   * any) stays up and bound until the swap, the queueing methods wait (`after`), and a newer
   * request takes over (a stale build is dropped by its token, and reuses the import already on
   * its way). What the build waits for is the journey engine: a form with no journeys, or whose
   * `features` leave journeys out, has the Noop pair at once and fetches nothing; a form with
   * journeys awaits the chunk, which resolves at once when it is already on the page. Either way
   * the runtime lands in a later microtask, and `datum-ready` with it. A journey with a page of
   * kind `review` waits for the Check answers chunk too (fetched beside the journeys chunk), so that
   * page is drawn with its list the first time it shows. A chunk that does not
   * arrive leaves the card with Retry and a `datum-error`, never the form drawn as one page.
   */
  public start(): void {
    const token = ++this.token;
    // A new build replaces a failed one: the card goes, and the form shows it is loading again.
    if (this.failure) {
      this.failure = undefined;
      this.host.alerts.clearJourneysUnavailable();
    }
    this.gate ??= openBuildGate();
    const bundle: Promise<Pick<JourneyEngineBundle, "engine" | "renderKit">> = this.host.needsJourneys()
      ? journeysBundle(this.host.definition()!)
      : Promise.resolve(NOOP_JOURNEY_BUNDLE);
    bundle.then(
      (loaded) => {
        if (token !== this.token) {
          // A newer request builds (and settles the waiting calls) instead.
          return;
        }
        if (!this.host.element.isConnected) {
          // Taken out of the page meanwhile: built when it is attached again, as a request would be.
          this.host.postpone();
          return;
        }
        try {
          this.build(loaded.engine, loaded.renderKit);
        } catch (error) {
          // Not a refused definition (that is told by the card): something broke the swap. The
          // calls waiting on it go ahead rather than hang, and the error is not swallowed.
          this.settle();
          this.settleReady({ error });
          throw error;
        }
      },
      (error: unknown) => {
        if (token === this.token) {
          this.fail(error);
        }
      }
    );
  }

  /**
   * The body of a build, with the journey engine the runtime runs and the kit its pages are drawn
   * with: the Noop pair, or the pair the journeys chunk holds. Always passed, never the page's
   * default (`setDefaultJourneyEngine`), which another bundle on the page may have set.
   */
  private build(journeyEngine: JourneyEngine, journeyKit: JourneyRenderKit): void {
    // A rebuild for the form already on the page (a new catalog, data sources, plugins, a
    // timeout, a policy) hands the answers typed so far to the runtime that replaces it. Only a
    // runtime built for this very definition hands its answers on: one built for another is
    // still bound while a build waits, and its answers are not this form's. A definition the
    // page has just put in place starts fresh, even the same object assigned again.
    const { host } = this;
    const fresh = this.fresh;
    this.fresh = false;
    const carried =
      !fresh && this.runtime && this.builtFor === host.definition() ? this.runtime.formValues() : undefined;
    // `values` the page assigned since they were last applied are its word on the answers, over
    // the ones carried across; otherwise they are the seed the carried answers were typed over.
    const valuesWin = host.valuesAssigned();
    // A `reset()` asked for this build: the page hears of it once the form is up.
    const announceReset = this.announceReset;
    this.announceReset = false;
    // The answers carry over, so what was typed into them is a change the page has yet to hear:
    // reported now, as unbinding drops whatever is still pending.
    if (carried && this.runtime) {
      host.reports.flushPendingChanges(this.runtime);
    }
    host.reports.unbind();
    const renderer = host.element.renderer!;
    host.alerts.clearFormError();
    // Read now: a page that heard of a change just reported may have put another in place.
    const definition = host.definition();
    if (!definition) {
      this.runtime = undefined;
      renderer.runtime = undefined;
      this.settle();
      return;
    }
    let runtime: FormRuntime;
    try {
      runtime = createFormRuntime(definition, {
        ...host.config(),
        // Built as the whole form: the journey the page asks for starts below, once
        // the prefill is in. Its first page, and whether `page` may be opened, are decided over
        // the answers the page seeded — a route's `when` may read a component on no page that
        // only the host fills — never over an empty form.
        journey: "form",
        // What runs a journey: the journeys chunk's engine for a form with journeys, else the Noop one.
        journeyEngine
      });
    } catch (error) {
      this.runtime = undefined;
      renderer.runtime = undefined;
      host.alerts.showFormError(error);
      reportError(
        host.element,
        "definition.build-failed",
        "The form definition could not be loaded into a runtime",
        error
      );
      this.settle();
      this.settleReady({ error });
      return;
    }
    this.runtime = runtime;
    this.builtFor = definition;
    // Two components with one id are one answer to the runtime: said once per build, in the
    // notice a refused definition gets and as a `datum-error`; the form is still drawn.
    const repeatedIds = duplicateComponentIds(definition.root);
    if (repeatedIds.length > 0) {
      const message = `The form has more than one component with the id ${repeatedIds.map((id) => `"${id}"`).join(", ")}; they share one value. Give each component its own id.`;
      host.alerts.showFormError(new Error(message));
      reportError(host.element, "definition.duplicate-ids", message);
    }
    host.built();
    // Prefill and locale go in before anything listens, so neither reads as a user change;
    // then the journey starts over them, before the first paint and before anything listens
    // (no `datum-page-change`, no draft save), as a start is the runtime's move.
    host.journey.awaitingAnswers = false;
    if (!valuesWin) {
      host.applyValues();
    }
    if (carried) {
      for (const { path, error } of runtime.setValues(carried)) {
        reportError(host.element, "answer.keep-failed", `Could not keep the answer of "${path}"`, error);
      }
    }
    if (valuesWin) {
      host.applyValues();
    }
    host.settle();
    // The kit before the runtime, so the renderer's first build of it draws the pages with it.
    host.journey.kit = journeyKit;
    if (renderer.journeyKit !== journeyKit) {
      renderer.journeyKit = journeyKit;
    }
    renderer.runtime = runtime;
    host.reports.bind(runtime);
    host.journey.reportStartRedirect(runtime);
    // Settled before `datum-ready` is heard, so a listener's own calls run at once; the calls that
    // waited run after the listeners, in the order they were made.
    this.settle();
    emit<DatumFormReadyDetail>(host.element, "datum-ready", { runtime });
    // The agent registrar hears of a rebuilt runtime here: its revision moves and an open session ends.
    host.landed(runtime);
    // One settled change for the whole form, after `datum-ready` and before `reset()` resolves.
    // Not through the write path: it arms no autosave, so a stored draft is left as it was.
    if (announceReset) {
      host.reports.emitChange(runtime, "", runtime.formValues());
    }
    // After the listeners have run, so whoever awaits `ready` meets a form its listeners have seen.
    this.settleReady();
    host.prefetchSandbox();
  }

  /** A build ended, with a runtime or without one: the calls waiting on it go ahead (and meet what is there). */
  private settle(): void {
    const { gate } = this;
    this.gate = undefined;
    gate?.resolve();
  }

  /**
   * The journeys runtime did not arrive (absent-code resilience): the form it was for
   * cannot run without it, and is never drawn as one page instead; the form it was to replace
   * belonged to another definition, so it goes too. The card says so, with Retry; the page hears
   * it once as `datum-error`, with the browser's error as `cause`; the calls that waited reject
   * with the same error, and so do the queueing methods until a build replaces it.
   */
  private fail(error: unknown): void {
    const failure = error instanceof Error ? error : new ChunkLoadError("The journeys runtime", error);
    this.host.reports.unbind();
    this.runtime = undefined;
    this.host.element.renderer!.runtime = undefined;
    this.failure = failure;
    this.host.alerts.showJourneysUnavailable(() => this.host.request());
    reportError(
      this.host.element,
      "journeys.unavailable",
      failure.message,
      (failure as { cause?: unknown }).cause ?? failure
    );
    const { gate } = this;
    this.gate = undefined;
    gate?.reject(failure);
    this.settleReady({ error: failure });
  }

  /**
   * For a method that cannot run before the form's runtime is built: while it
   * is building (every form does, for a microtask at least), `run` once it is (the calls in the order they were made), or the load's error
   * when the journeys runtime does not arrive; after that failure, until a build replaces it, the
   * same error at once. `undefined` when the method runs now.
   */
  public after<T>(run: () => Promise<T>): Promise<T> | undefined {
    if (this.gate) {
      return this.gate.promise.then(run);
    }
    if (this.failure) {
      return Promise.reject(this.failure);
    }
    return undefined;
  }

  /** The runtime; throws, with why, while there is none. */
  public require(): FormRuntime {
    if (!this.runtime) {
      // A journey form whose runtime did not arrive: that is why there is no form.
      if (this.failure) {
        throw this.failure;
      }
      throw new Error("<datum-form> has no form yet: set `definition` (or `src`) first");
    }
    return this.runtime;
  }

  /**
   * The runtime, for a method that answers synchronously and so cannot wait for the form's
   * runtime: it throws while a build is pending, even over the form it will replace.
   */
  public requireBuilt(): FormRuntime {
    if (this.gate) {
      throw new Error(
        "<datum-form> has no form yet: the form is still building; call this after datum-ready (or await `ready`)"
      );
    }
    return this.require();
  }
}
