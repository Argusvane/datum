/**
 * The journey side of <datum-form>: which journey the page asks for and the page it opens on,
 * taken up on the running form, the moves reported as `datum-page-change`, and the way to the
 * service a journey's checks take.
 */
import {
  NoopJourneyRenderKit,
  readJourneys,
  resolveJourneySelection,
  type FormError,
  type FormFeature,
  type FormRuntime,
  type JourneyHostChoice,
  type JourneyRenderKit,
  type JourneyServerValidator,
  type PageChangeDirection,
  type PageChangedEventData
} from "@argusvane/datum-engine";

import type { DatumFormElement } from "../form-element.js";
import type { DatumFormPageChangeDetail } from "../form-element-types.js";
import { createFetchJourneyValidator, loadServerValidator } from "../server-validator-loader.js";
import { emit, reportError } from "../support.js";

function isBlocking(error: FormError): boolean {
  return (error.severity ?? "error") === "error";
}

/** What {@link FormJourney} reads of the element it serves. */
export interface FormJourneyHost {
  /** The element, by its public surface: the definition and the renderer. */
  element: Pick<DatumFormElement, "definition" | "renderer"> & HTMLElement;
  /** The runtime bound now, if any. */
  runtime: () => FormRuntime | undefined;
  allows: (feature: FormFeature) => boolean;
  ignoreLeftOut: (feature: FormFeature, asked: string) => void;
  /** A lazy chunk that did not arrive, told to the page as `datum-error`. */
  reportChunkLoadFailure: (error: unknown) => void;
}

/** The element's journey: the page's choice, the page asked for, and the validator for the checks. */
export class FormJourney {
  /** The page's say in which journey opens: an id, `"form"` or `"journey"`; unset, the definition's. */
  public choice: JourneyHostChoice = undefined;
  /** The page a journey opens on, or is taken to, when the person may reach it. */
  public page: string | undefined;
  public serverValidator: JourneyServerValidator | undefined;
  public validateUrl: string | undefined;
  /**
   * The journey the element last started had no page to show for the answers then (every page
   * skipped): new `values` may give it one, so it is tried again when they land.
   */
  public awaitingAnswers = false;
  /** What the bound runtime's pages are drawn and reported with: the loaded kit for a journey form, else the Noop one. */
  public kit: JourneyRenderKit = NoopJourneyRenderKit;
  /** The `page` the host asked for, which the answers could not reach when the journey started: said once the runtime is bound. */
  private redirectedFromStart = false;
  /** The unknown journey id last warned about: once per choice, however often it is applied. */
  private warnedJourneyId: string | undefined;
  /** The validator built over `validate-url`, kept while the URL is the same one. */
  private fetchValidator: { url: string; validator: JourneyServerValidator } | undefined;

  private readonly host: FormJourneyHost;

  constructor(host: FormJourneyHost) {
    this.host = host;
  }

  /** `journey` set: a new choice is warned about afresh. */
  public choose(value: JourneyHostChoice): void {
    const next = value === "" ? undefined : value;
    if (next !== this.choice) {
      this.warnedJourneyId = undefined;
    }
    this.choice = next;
  }

  /** The way to the service a journey's checks take: the page's function, else one posting to `validate-url`. */
  public validator(): JourneyServerValidator | undefined {
    if (!this.host.allows("server-validation")) {
      if (this.serverValidator || this.validateUrl !== undefined) {
        this.host.ignoreLeftOut("server-validation", "the serverValidator and validate-url settings");
      }
      return undefined;
    }
    if (this.serverValidator) {
      return this.serverValidator;
    }
    const url = this.validateUrl;
    // Only journey checks use the validator, so without journeys its chunk is never requested.
    if (url === undefined || !this.host.allows("journeys")) {
      return undefined;
    }
    if (this.fetchValidator?.url !== url) {
      const report = this.host.reportChunkLoadFailure;
      // The code behind the validator is a lazy chunk: asked for now that `validate-url`
      // is applied, so the first check does not wait for it; a check made before it has arrived
      // waits, and a load that failed is the check's failure to report, not an unhandled one here.
      loadServerValidator().catch((error: unknown) => report(error));
      const fetchValidator = createFetchJourneyValidator(url);
      // A check made while the chunk is missing is the journey's unavailable-server case (it blocks
      // by default); the page also hears why, as `datum-error`.
      const validator: JourneyServerValidator = async (request, call) => {
        try {
          return await fetchValidator(request, call);
        } catch (error) {
          report(error);
          throw error;
        }
      };
      this.fetchValidator = { url, validator };
    }
    return this.fetchValidator.validator;
  }

  /**
   * Takes up a new `journey` on the running form: the journey it names starts over the answers
   * already typed (on `page`, when the person may reach it), `"form"` leaves the journey for
   * the whole form, and the journey already running is left as it is. What the definition
   * decides when the page names nothing, or names a journey the form does not have, is worked
   * out as the runtime works it out when it is built. It also starts the journey on a runtime
   * the element has just built as the whole form, over the prefill. `true` when a journey
   * started or was left; a journey with no page to show for the answers is remembered, and
   * tried again when new `values` land.
   */
  public apply(): boolean {
    const runtime = this.host.runtime();
    if (!runtime) {
      return false;
    }
    // The list leaves journeys out: the runtime was built as the whole form and stays one; a
    // definition that has journeys, or a `journey` or `page` the page set, is ignored with one warning.
    if (!this.host.allows("journeys")) {
      const definition = this.host.element.definition;
      // Asked of the definition itself: the runtime here is built with the Noop engine and lists no journeys.
      if (
        (definition !== undefined && readJourneys(definition).length > 0) ||
        (this.choice !== undefined && this.choice !== "form") ||
        this.page !== undefined
      ) {
        this.host.ignoreLeftOut("journeys", "the definition's journeys and the journey and page settings");
      }
      this.awaitingAnswers = false;
      return false;
    }
    const opening = resolveJourneySelection({ journey: runtime.journeyConfiguration() }, this.choice);
    if (opening.unknownJourneyId !== undefined && opening.unknownJourneyId !== this.warnedJourneyId) {
      this.warnedJourneyId = opening.unknownJourneyId;
      console.warn(
        `[${this.host.element.tagName.toLowerCase()}] The form has no journey "${opening.unknownJourneyId}": ${
          opening.selection.kind === "journey"
            ? `opening its journey "${opening.selection.journeyId}" instead`
            : "opening the whole form instead"
        }.`
      );
    }
    const running = runtime.journeyView()?.journeyId;
    if (opening.selection.kind === "form") {
      this.awaitingAnswers = false;
      if (running === undefined) {
        return false;
      }
      runtime.leaveJourney();
      return true;
    }
    if (running === opening.selection.journeyId) {
      this.awaitingAnswers = false;
      return false;
    }
    const started = runtime.startJourney(
      opening.selection.journeyId,
      this.page !== undefined ? { pageId: this.page } : {}
    );
    this.awaitingAnswers = !started.ok && started.reason === "unreachable";
    this.redirectedFromStart = started.ok && this.page !== undefined && started.pageId !== this.page;
    return started.ok;
  }

  /** Takes the running journey to `page`, as a jump the runtime allows only to a page already reached. */
  public applyPage(): void {
    if (!this.host.allows("journeys")) {
      return;
    }
    const runtime = this.host.runtime();
    const pageId = this.page;
    const view = runtime?.journeyView();
    if (!runtime || pageId === undefined || !view || view.pageId === pageId) {
      return;
    }
    void runtime
      .goToPage(pageId)
      .then((result) => {
        if (!result.ok && result.reason === "unreachable") {
          this.reportRedirect(runtime, view.pageId);
        }
      })
      .catch((error: unknown) => {
        reportError(this.host.element, "journey.page-failed", `Could not open the journey's page "${pageId}"`, error);
      });
  }

  /** A `page` the journey's start could not reach, said once the runtime is bound. */
  public reportStartRedirect(runtime: FormRuntime): void {
    if (this.redirectedFromStart) {
      this.redirectedFromStart = false;
      this.reportRedirect(runtime, null);
    }
  }

  /** A refused `page`: the page the person is on says so (muted, polite) until the next move, and `datum-page-change` reports the `"redirect"`. */
  private reportRedirect(runtime: FormRuntime, fromPageId: string | null): void {
    const view = runtime.journeyView();
    if (!view || this.host.runtime() !== runtime) {
      return;
    }
    const renderer = this.host.element.renderer;
    if (renderer) {
      renderer.pageRedirected = true;
    }
    this.emitPageChange(runtime, {
      journeyId: view.journeyId,
      fromPageId,
      toPageId: view.pageId,
      direction: "redirect",
      index: view.index,
      total: view.path.length
    });
  }

  /** `datum-page-change` for a move the runtime made, worded as the page it opened is drawn. */
  public emitPageChange(
    runtime: FormRuntime,
    data: Omit<PageChangedEventData, "direction"> & { direction: PageChangeDirection | "redirect" }
  ): void {
    const view = runtime.journeyView();
    const state = runtime.state();
    // Through the kit the runtime was built with: only a journey form moves, and its kit is the loaded one.
    const kit = this.kit;
    const meta =
      view && view.pageId === data.toPageId
        ? // A page holding nodes of its own is drawn from the combined root.
          kit.buildMeta(runtime.journeyRenderRoot()?.root ?? runtime.formRoot(), view, {
            locale: state.locale,
            translations: runtime.translations(),
            translationCatalog: runtime.translationCatalog(),
            effectiveStates: runtime.effectiveStatesMap()
          })
        : undefined;
    emit<DatumFormPageChangeDetail>(this.host.element, "datum-page-change", {
      journeyId: data.journeyId,
      pageId: data.toPageId,
      fromPageId: data.fromPageId,
      direction: data.direction,
      index: data.index,
      total: data.total,
      title: meta?.title ?? data.toPageId,
      kind: meta?.kind ?? "questions",
      // As the page shows them: a form field's moved onto the node standing for it, once.
      errorCount: kit.pageErrors(runtime.errors(), view?.hosts).filter(isBlocking).length,
      ...(data.returnPageId !== undefined ? { returnPageId: data.returnPageId } : {})
    });
  }
}
