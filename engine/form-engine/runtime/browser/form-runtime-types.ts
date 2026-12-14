/**
 * What `FormRuntime` is built from (`FormRuntimeDependencies`) and the shapes its methods take and
 * return: a submit's options and result, a values check, a navigation, a draft restored.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { JourneyConfiguration, JourneyHostChoice } from "../../core/schema/journey.js";
import type { JourneyServerValidator } from "../../core/journey/journey-types.js";
import type { JourneyEngine } from "./journey-engine.js";
import type { AgentProvenance, FormHooks } from "../../core/events/hooks.js";
import type { EventBus } from "../../core/events/event-bus.js";
import type { SemanticStateResolver } from "./runtime-orchestrator.js";
import type { DraftStore } from "../../persistence/core/draft-store.js";
import type { DraftCompatibilityPolicy } from "../../persistence/core/draft-compatibility.js";
import type { CanonicalSubmission, SubmissionVersionContext } from "../../core/submission/canonical-submission.js";
import type { SubmissionModeRegistry } from "../../core/submission/submission-modes.js";
import type { SubmissionHandlerRegistry } from "../../registry/submission/submission-handler-registry.js";
import type {
  SignedSubmissionDocument,
  SigningProvider,
  SignatureResult,
  SubmissionSigningOptions
} from "../../core/submission/signing.js";
import type { ComponentRegistry } from "../../registry/components/component-registry.js";
import type { DataSourceRuntime, TranslationCatalog } from "../../core/schema/contracts.js";
import type { FormError } from "../../core/errors/form-error.js";
import type { PluginPlatform } from "../../plugins/platform/plugin-platform.js";
import type { ValidationPipeline } from "../../validation/core/validation-pipeline.js";
import type { ErrorStore } from "../../validation/core/error-store.js";
import type {
  WasmValidationHost,
  WasmAbiCheck,
  WasmSandboxPolicy,
  WasmLogLevel,
  WasmUnknownFieldsMode
} from "../../validation/wasm/wasm-validation-host.js";
import type { ServerValidationRunner } from "../../validation/server/server-validation.js";
import type { PluginRegistry } from "../../registry/plugins/plugin-registry.js";
import type { FormulaErrorPolicy } from "../../core/expressions/expression.js";
import type { FormulaFunctionRegistry } from "../../registry/formula-functions/formula-function-registry.js";
import type { NonScalarAnswerError, WrongShapeAnswerError } from "./runtime-errors.js";

/** What {@link FormRuntime.hydrateFromDraft} restored without: each answer left out, and why. */
export interface DraftRestoreResult {
  dropped: Array<{ path: string; error: NonScalarAnswerError | WrongShapeAnswerError }>;
}

/**
 * Runtime-level version identity captured into drafts on save. Mirrors the client half of
 * {@link SubmissionVersionContext} without submission-time server fields.
 */
export interface RuntimeVersionContext {
  formVersion: string;
  schemaVersion: string;
  rendererVersion: string;
}

export interface FormRuntimeDependencies {
  eventBus?: EventBus;
  hooks?: FormHooks;
  validationPipeline: ValidationPipeline;
  submissionModes: SubmissionModeRegistry;
  wasmValidationHost?: WasmValidationHost;
  /**
   * How {@link wasmValidationHost} is held to this engine's ABI (`WASM_ABI_VERSION`) when the
   * runtime is built: `"strict"` (the default) throws for a host whose `abiVersion` is another
   * version or is not stated; `"allow-unstated"` builds over a host that states none (one
   * standing for a server that does not expose its ABI). A host that states another version
   * throws under either word.
   */
  wasmAbiCheck?: WasmAbiCheck;
  /**
   * Resolves the deterministic external-data snapshot injected into the wasm validation
   * context: the host gathers whatever data-source results validation needs —
   * the sandbox itself never fetches. Every key must be allowlisted via
   * {@link wasmPolicy}'s `allowedExternalDataKeys` or the run is rejected at the ABI.
   */
  wasmExternalDataProvider?: (context: {
    formId: string;
    values: Record<string, unknown>;
    locale?: string;
  }) => Promise<Record<string, unknown>>;
  /**
   * Policy for wasm validation runs. Privileges must remain all-`false` (the host throws
   * otherwise); this exists so a host can set `allowedExternalDataKeys` for the data its
   * {@link wasmExternalDataProvider} injects. Defaults to `WasmValidationHost.STRICT_POLICY`.
   */
  wasmPolicy?: WasmSandboxPolicy;
  /**
   * Default for what the sandbox does with submitted keys the schema does not define:
   * `"strip"` (silently removed — the default), `"keep"`, or `"reject"` (blocks with
   * `unknown_field` errors). Overridable per call via `submit()`'s `options`.
   */
  wasmUnknownFields?: WasmUnknownFieldsMode;
  /**
   * Default for what the sandbox's run log keeps: `"off"`, `"error"`, `"warn"`
   * (the kernel's own default), `"info"` or `"debug"`. The log comes back on
   * `WASM_VALIDATION_COMPLETED` as `response.logs`. Overridable per call via `submit()`'s
   * `options`.
   */
  wasmLogLevel?: WasmLogLevel;
  serverValidationRunner?: ServerValidationRunner;
  dataSources?: DataSourceRuntime;
  pluginRegistry?: PluginRegistry;
  pluginPlatform?: PluginPlatform;
  /**
   * Post-acceptance submission handlers invoked after `SUBMISSION_COMPLETED`. Handlers
   * contributed by installed plugins (via `pluginPlatform`) are appended to these.
   */
  submissionHandlerRegistry?: SubmissionHandlerRegistry;
  draftStore?: DraftStore;
  versionContext?: RuntimeVersionContext;
  semanticStateResolver?: SemanticStateResolver;
  hostContext?: Record<string, unknown>;
  /** Supplies the service bag passed to server validation hooks (policy-guarded by the runner). */
  serverServicesProvider?: () => Record<string, unknown>;
  /** Required for submission modes with `sign === true`: the default signer, the one a signing mode forces. */
  signingProvider?: SigningProvider;
  /**
   * Further signers a submission may name by id (`SubmitOptions.signWith`, a button's
   * `signature` option): a WebAuthn provider beside a server-side one. The default
   * `signingProvider` is reachable by its id too.
   */
  signingProviders?: SigningProvider[];
  /**
   * The provider every submission signs with when the call names none ("signature required"): a submission signs whether or not its mode does, and a missing
   * provider refuses it (`signing.providerMissing`) — never delivered unsigned. A call's own
   * `signWith` (a button's `signature` option) still wins.
   */
  signWith?: string;
  /**
   * How submissions are signed — what is hashed, where the signatures land, in
   * which canonical text (`"jcs"` by default) — and the signing statement the signer
   * agrees to, signed with the document. The default is embedded, over the whole envelope.
   */
  signing?: SubmissionSigningOptions;
  /** Used to auto-populate `client.components` manifest entries during submit. */
  componentRegistry?: ComponentRegistry;
  /** Which of the host's form versions `hydrateFromDraft` takes a draft from; the schema version must always match. */
  draftCompatibilityPolicy?: DraftCompatibilityPolicy;
  /**
   * The host's translations of the form's texts, sourced by the host — fetched,
   * bundled, read from a database, however it likes — and handed to the runtime ready-made, in
   * the shape of the definition's own `translations` map (locale → kind → owner → property,
   * string leaves). The runtime never fetches translations itself: supplying (or not supplying)
   * this is the whole translation-loading story. Resolution order per text: the catalog's entry
   * for the locale, the definition's own, then the default-language string.
   */
  translationCatalog?: TranslationCatalog;
  /**
   * The PDF layouts this runtime renders under, for a host that keeps them
   * outside the definition — a layout designer editing them while the form runs, a layout
   * library shared by several forms. A function is read on every render, so the layouts
   * may change without rebuilding the runtime (and losing what has been typed). Absent, the
   * definition's own `pdf` block applies.
   */
  pdfConfiguration?: PdfConfiguration | (() => PdfConfiguration | undefined);
  /**
   * The journeys this runtime runs, in place of the definition's own `journey`
   * block — for a builder previewing journeys while they are edited. A function is read on
   * every recompute, so a page or a route may change without rebuilding the runtime. Only a
   * preview should set it: a server judges a submission by the definition's journeys, so a
   * form in service keeps them there.
   */
  journeyConfiguration?: JourneyConfiguration | (() => JourneyConfiguration | undefined);
  /**
   * Which journey the form opens as, when the host says: a journey's id, `"form"`
   * for the whole form on one page, or `"journey"` for the definition's default journey even
   * when the definition opens as a form. Absent, the definition decides. A journey the form
   * does not have is warned about once and the definition decides instead.
   */
  journey?: JourneyHostChoice;
  /**
   * The page the journey opens on — a resume point. Honoured only when the page is reachable
   * (on the path, at or before the first page not yet completed). Nothing is completed when a
   * journey starts, so at first that is the first page alone; a later page is kept until a
   * draft is restored (`hydrateFromDraft`) whose completed pages reach it, and the journey then
   * opens on it rather than on the draft's own page. The person's first move forgets it.
   */
  page?: string;
  /**
   * The host's way to its server for the checks a journey asks for: a page's on
   * Continue (`validation.server`) and the whole journey's when it is submitted
   * (`validation.end: "server"`). The definition says when a check runs; this says how.
   * Without one, a check the journey asks for counts as the server being unavailable (and the
   * console says once how to set one), so a host that forgot the wiring never ships unchecked
   * journeys. {@link FormRuntime.setJourneyServerValidator} replaces it without a rebuild.
   */
  journeyServerValidator?: JourneyServerValidator;
  /**
   * The version context a journey's check stamps into the submission envelope it hands the
   * validator (`document`, which `createFetchJourneyValidator` posts to a Datum host), enriched
   * and canonicalized as {@link FormRuntime.submit} does with its own. Absent: checks carry no
   * envelope. `submit` takes its version context from its caller, never from here.
   */
  submissionVersionContext?: SubmissionVersionContext;
  /**
   * How long a check against the host's server may take before it counts as unavailable, in
   * milliseconds. Absent: 10000. `0`: no limit (the validator's own, if it has one).
   */
  journeyServerValidationTimeoutMs?: number;
  /**
   * The journey machinery this runtime asks: the path, the ownership, a page's view,
   * a move's checks, a server check's key. Absent, the default engine
   * (`setDefaultJourneyEngine`; the Noop one until a host sets another), which has no
   * journeys: a definition that declares some is warned about once and runs as one page.
   * `<datum-form>` passes the engine it loaded; a host building runtimes itself passes
   * `EagerJourneyEngine` or sets it as the default once at startup.
   */
  journeyEngine?: JourneyEngine;
  /**
   * How long a data source may take to answer before it counts as failed, in milliseconds:
   * the request ends with an error naming the source, which the renderer draws
   * under the field and reports as `datum-error`. Absent: 15000. `0`: no limit.
   */
  dataSourceTimeoutMs?: number;
  /**
   * What the runtime does with a rule whose formula does not parse, or a scope a rule may not
   * take: `"fail"` (the default) refuses the definition
   * (the constructor throws a {@link FormulaError}); `"warn"`, the explicit opt-in for preview
   * and staging, drops the rule, says so on the console and publishes `FORMULA_INVALID`.
   * Overrides the form's own `root.configuration.formulaErrors`; absent, the form's word, else
   * `"fail"`. A `submit()` may say otherwise for the sandbox's run
   * (`SubmitOptions.formulaErrors`).
   */
  formulaErrors?: FormulaErrorPolicy;
  /**
   * What the runtime does with a regular expression of a catastrophic shape (a repeat of a repeat
   * such as `(x+)+`, a repeated back-reference; `kernelRegexRisky`): `"refuse"` (the default)
   * reads a literal `matches` pattern as a formula problem (`pattern.risky`, judged by
   * `formulaErrors`) and does not run a field's `pattern` of that shape; `"allow"` runs them.
   * What a submit tells the sandbox, which judges by the same word.
   */
  riskyPatterns?: "refuse" | "allow";
  /**
   * The calendar day the rules read (`today()`, `age()`), as `YYYY-MM-DD`, or a function read
   * at the top of every recompute. Absent: the day where the code runs
   * ({@link localCalendarDate}). What the sandbox is told at submit, so a server given no day
   * of its own judges by the browser's.
   */
  today?: string | (() => string);
  /**
   * The most rows a collection may hold, a data grid and a repeating section alike: the host's
   * cap, a positive safe integer; absent, 500. Adding a row past it is refused (`addRow`, a
   * `setValue` at an entry past it), the Add button is disabled there, and the field-constraints
   * stage refuses a collection holding more (`rows.max`). A grid's own `maxRows` applies below
   * it. Not a setting of the form: an author cannot raise it, and an authored `minRows` or
   * `maxRows` is read as at most 500 whatever the cap. What the sandbox is told at submit, and
   * what a server is given as its own `rowsCap`, so both sides hold the same number. Any other
   * value throws a `RangeError` when the runtime is built. `undefined` is the same as absent.
   */
  rowsCap?: number | undefined;
  /**
   * Formula functions beyond the plugin platform's: a host wiring functions without
   * a platform registers them here. The platform's registry (`pluginPlatform.formulaFunctions`)
   * is read as well; the two must not share a name.
   */
  formulaFunctions?: FormulaFunctionRegistry;
}

export interface DataSourceResolutionRequest {
  componentId: string;
  sourcePropertyPath?: string;
  query?: Record<string, unknown>;
  /** The locale the source loads in, for a render in another language than the runtime's (`buildRuntimeRenderOutput`'s `locale`); else the runtime's own. */
  locale?: string | undefined;
}

export interface SubmitOptions {
  /**
   * Per-submission override of the sandbox's unknown-submitted-fields policy (see
   * `FormRuntimeDependencies.wasmUnknownFields`). Only meaningful when a
   * `wasmValidationHost` is configured.
   */
  wasmUnknownFields?: WasmUnknownFieldsMode;
  /** Per-submission override of what the sandbox's run log keeps (see `FormRuntimeDependencies.wasmLogLevel`). */
  wasmLogLevel?: WasmLogLevel;
  /** Per-submission override of the sandbox's formula policy (see `FormRuntimeDependencies.formulaErrors`). */
  formulaErrors?: FormulaErrorPolicy;
  /**
   * Sign this submission with the provider of that id — what a button's
   * `signature: "webauthn"` option asks for — whether or not the mode signs. An id no
   * provider carries is refused as `signing.providerMissing`.
   */
  signWith?: string;
  /** Per-submission override of the signing format and statement (see `FormRuntimeDependencies.signing`). */
  signing?: SubmissionSigningOptions;
  /** The component that triggered the submission, handed to the signing provider. */
  trigger?: { componentId?: string };
  /**
   * `"skip"` leaves out the journey's check against the host's server at its end —
   * what a download button asks, so a person offline can still keep their answers. Absent:
   * the check runs whenever the journey asks for it.
   */
  journeyEndCheck?: "skip";
  /**
   * The page's account of the answers the agent tools wrote, as the caller
   * worked it out (the `<datum-form>` element; a runtime driven without one, its agent host).
   * The runtime does not know agents: it puts a frozen copy into the `beforeSubmit` and
   * `afterSubmit` hook contexts as `agent` and nowhere else, not the envelope, the signing
   * request, the value transforms or a draft. Absent, the contexts carry no `agent`.
   */
  agent?: AgentProvenance;
}

export interface SubmitResult {
  accepted: boolean;
  errors: ReturnType<ErrorStore["listAll"]>;
  canonicalSubmission?: CanonicalSubmission;
  signatures?: SignatureResult[];
  /**
   * Under the `"wrapper"` placement: the document to deliver — the envelope untouched
   * as `payload`, the signatures beside it. Absent under `"embedded"`, where the signatures are
   * on `canonicalSubmission` itself.
   */
  signed?: SignedSubmissionDocument;
  /**
   * Delivery failures from post-acceptance submission handlers. Present only when a handler
   * threw; the submission is still `accepted: true` (delivery failure does not un-accept).
   */
  handlerErrors?: Array<{ id: string; message: string }>;
}

/** What {@link FormRuntime.checkValues} is asked: a page to keep to, and the sandbox overrides `submit` takes. */
export interface CheckValuesOptions extends Pick<
  SubmitOptions,
  "wasmUnknownFields" | "wasmLogLevel" | "formulaErrors"
> {
  /**
   * A page of the running journey: only the errors on its components are kept, as
   * `validate({ page })` keeps them, and of the sandbox's those on no component too, bar
   * `journey.exit` (the exit is the path's verdict, not the page's). Absent: the whole form,
   * with an exit path refused first, as `submit` refuses it.
   */
  page?: string;
}

/** What {@link FormRuntime.checkValues} found. */
export interface CheckValuesResult {
  /** Whether a submit over these answers would be refused: an error that blocks was found. */
  refused: boolean;
  /**
   * The errors the check that refused raised, as `submit` returns them: the pipeline's, the
   * exit's or the sandbox's. With nothing refused, the pipeline's and the sandbox's that do not
   * block (warnings, information).
   */
  errors: FormError[];
  /** Which check refused: the pipeline (`"validation"`), the journey's exit path, or the sandbox. Absent when nothing did. */
  refusedBy?: "validation" | "journey" | "wasm";
}

export interface NavigationResult {
  ok: boolean;
  currentStepId: string | undefined;
  reason?: string;
}
