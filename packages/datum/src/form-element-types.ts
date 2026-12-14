/**
 * The public types of <datum-form>: the detail of each event it fires, and the shapes of the
 * properties a page assigns (the sandbox host, the external data a sandbox run is given, the mode,
 * the data sources). form-element.ts re-exports them.
 */
import {
  FormRuntime,
  WasmValidationHost,
  type AgentProvenance,
  type CanonicalSubmission,
  type DataSourceInputs,
  type DataSourceSet,
  type FormError,
  type JourneyPageKind,
  type PageChangeDirection,
  type RenderMode,
  type SignedSubmissionDocument,
  type SubmitResult,
  type WasmLogEntry,
  type WasmLogLevel,
  type WasmSubmissionOutcome
} from "@argusvane/datum-engine";

/** Detail of `datum-submit`: the outcome of `FormRuntime.submit` for the embedded form. */
export interface DatumFormSubmitDetail {
  accepted: boolean;
  /** The canonical submission envelope, present when accepted. */
  submission: CanonicalSubmission | undefined;
  errors: FormError[];
  /** The full runtime result, for a page that wants the signatures or handler errors. */
  result: SubmitResult;
  /**
   * Under the `"wrapper"` signing placement: the document to deliver — the envelope
   * untouched as its `payload`, the signatures beside it. Absent under `"embedded"`, where the
   * signatures ride on `submission` itself.
   */
  signed?: SignedSubmissionDocument;
  /**
   * `"agent"` when an agent tool submitted the form: the way a page tells
   * an assistant's submit from the person's. Absent otherwise; never forwarded to the runtime.
   */
  trigger?: "agent";
  /**
   * The page's account of the answers the agent tools wrote:
   * which submitted answers they wrote last, whether they were ever involved, who started this
   * submit. Absent when the agent tools were never live for this form since it loaded (never
   * registered, or only ever sealed by `agent-access="definition"`).
   * Client-side and advisory, never in the canonical envelope; the `beforeSubmit` and
   * `afterSubmit` hooks get a frozen copy as `context.agent`.
   */
  agent?: AgentProvenance;
  /**
   * Keeps the form submitting until `promise` settles: the page hands over its
   * delivery — the `fetch` of the envelope — and the form stays locked, its status line up,
   * until the reply is in. Call it while the event is being dispatched, or while an earlier
   * extension is still pending; afterwards it throws. A rejected promise is reported as
   * `datum-error` and lifts the lock like a resolved one — what the page shows for it is
   * the page's `catch` (`setErrors`).
   */
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Detail of `datum-change`: a value changed. `path` is the value path written (a component
 * id, or `container.field` inside a data-scoping container), `value` what it now holds, and
 * `values` the whole form's current values.
 *
 * Not one per keystroke: a value typed in reports once it has settled — under
 * `change-on="input"` (the default) after `change-debounce` ms without another keystroke or
 * when the field is left, whichever comes first; under `change-on="commit"` only when the
 * field is left. A pick (a select, a checkbox, a radio, a clickable renderer) and a value the
 * page writes report at once. What is still pending is reported before `datum-submit`.
 *
 * The form's answers alone: `values` never holds what a presentation's own fields
 * hold (`presentationValues()` does), and a write to one is not reported by its path — what
 * it moves on the form is: each worked-out value it feeds that changed, as a change of that
 * form field. An alias writes the form field it fills, and is reported as that field.
 */
export interface DatumFormChangeDetail {
  path: string | undefined;
  value: unknown;
  values: Record<string, unknown>;
}

/** Detail of `datum-validated`: the errors after `validate()` ran. */
export interface DatumFormValidatedDetail {
  errors: FormError[];
}

/** Detail of `datum-ready`: a runtime was built for the current definition. */
export interface DatumFormReadyDetail {
  runtime: FormRuntime;
}

/** Detail of `datum-wasm-ready`: the sandbox behind the form has arrived. */
export interface DatumFormWasmReadyDetail {
  host: WasmValidationHost;
}

/**
 * Detail of `datum-wasm-validated`: what crossed the sandbox at a submit. `logs` is
 * the run log — the kernel's steps and what the rules said, at the level
 * `wasm-log-level` asked for — for the page to forward to its console or its logger; the
 * sandbox itself has none. `outcome` is the sandbox's answer, `executionError` why it gave
 * none.
 */
export interface DatumFormWasmValidatedDetail {
  blocked: boolean;
  durationMs: number;
  unknownFields: string;
  logLevel?: WasmLogLevel;
  values: Record<string, unknown>;
  externalData?: Record<string, unknown>;
  outcome?: WasmSubmissionOutcome;
  executionError?: string;
  logs: WasmLogEntry[];
}

/**
 * Detail of `datum-page-change`: a journey moved to another page — on Continue
 * (`"forward"`), Back (`"back"`), a jump to a page already reached (`"jump"`), a Check answers
 * page's Change link (`"change"`: `returnPageId` names the Check answers page, which Continue goes
 * back to; it stays on each move until the person is there again), to the page holding an error
 * after a blocked submit (`"error"`), a journey started over the running form (`"start"`) or a
 * draft restored (`"resume"`). `"redirect"` reports a page the host asked for
 * (the `page` attribute) that the answers cannot reach: `pageId` is the page the person is on instead,
 * and the page draws a polite line saying so until the next move. `index` and `total` place the page on
 * the path as the answers draw it now (0-based; every page on it, an exit page included),
 * `title` is its heading in the form's locale, and `errorCount` the errors that block which
 * the page shows — on its fields and in its summary. For a page keeping the address bar in
 * step (`history.pushState` here, `goToPage` on `popstate`) or prefixing its title with
 * "Error: " while the page has errors.
 */
export interface DatumFormPageChangeDetail {
  journeyId: string;
  pageId: string;
  /** `null` when the journey has just started. */
  fromPageId: string | null;
  direction: PageChangeDirection | "redirect";
  index: number;
  total: number;
  title: string;
  kind: JourneyPageKind;
  errorCount: number;
  /** The Check answers page the person is on the way back to after a Change link; absent otherwise. */
  returnPageId?: string;
}

/** A journey the form declares, as `journeys()` lists it for a page offering a choice. */
export interface DatumFormJourneyOption {
  id: string;
  /** Its `name` in the form's locale, else its id. */
  label: string;
}

/**
 * When a value typed into a field is reported as `datum-change`: `"input"` once
 * typing pauses for `change-debounce` ms (or the field is left), `"commit"` only when the
 * field is left.
 */
export type DatumFormChangeOn = "input" | "commit";

/** What a submit hands the page's external-data resolver: the form's id, the values as submitted, the locale. */
export interface DatumFormWasmExternalDataContext {
  formId: string;
  values: Record<string, unknown>;
  locale?: string | undefined;
}

/**
 * What the page injects into the sandbox beside the values: a snapshot, or a
 * function resolving one per submit. The sandbox itself never fetches, so whatever the rules
 * need to read — a list from the server, today's date — is gathered here, outside it. Every
 * value must be plain data.
 */
export type DatumFormWasmExternalData =
  | Record<string, unknown>
  | ((context: DatumFormWasmExternalDataContext) => Record<string, unknown> | Promise<Record<string, unknown>>);

/** A sandbox the page built: a host, or a promise of one (a submit before it arrives waits for it). */
export type DatumFormWasmHost = WasmValidationHost | Promise<WasmValidationHost>;

/** What `mode` accepts: the two the renderer paints. */
export type DatumFormMode = Extract<RenderMode, "interactive" | "readonly">;

/** A page's data sources: what `defineDataSources` takes, or a set it already built. */
export type DatumFormDataSources = DataSourceInputs | DataSourceSet;
