/**
 * FormRuntime's validation runs: a whole-form run (`validate`, a submit, a journey page's
 * Continue) and the check of one field as it is committed (`validatePath`). Each runs the pipeline
 * over the answers as they stand, applies the hidden-validation policy and, while it is still
 * current, stores what it found and announces it. What a run reads of the runtime — the state, the
 * events, the hooks, the error store, the journey's own fields — comes through {@link FormValidationHost}.
 */
import { kernelOwn } from "../../../core/state/submittable-fold.js";
import {
  FormEventType,
  type ValidationCompletedEventData,
  type ValidationFailedEventData,
  type ValidationPendingChangedEventData,
  type ValidationStartedEventData
} from "../../../core/events/event-types.js";
import { runHookSeries } from "../../../core/events/hooks.js";
import { type FormState } from "../../../core/state/form-state.js";
import { sameAnswer } from "../../../core/state/answer-shape.js";
import { parseComponentPath, stringifyComponentPath } from "../../../core/tree/component-path.js";
import type { ValidationResult } from "../../../core/schema/contracts.js";
import type { FormError } from "../../../core/errors/form-error.js";
import { type PathRunOutcome } from "../path-validation-runs.js";
import { readValidateOnSetting } from "../../../core/schema/validate-on-setting.js";
import type { FieldConstraintsContext } from "../../../validation/core/field-constraints.js";
import { ErrorStore } from "../../../validation/core/error-store.js";
import { entryKeyOf, inEntry } from "../answer-shapes.js";
import type { FormDefinition } from "../../../core/schema/types.js";
import type { JourneyNavigation } from "../journey-engine.js";
import type { FormHooks } from "../../../core/events/hooks.js";
import type { EventBus } from "../../../core/events/event-bus.js";
import type { FormStateStore } from "../../../core/state/form-state.js";
import type { CollectionRuntime } from "../collection-runtime.js";
import type { ServerErrors } from "./server-errors.js";
import type { ValidationAttempts } from "./validation-attempts.js";
import type { ValidationContexts } from "./validation-context.js";
import type { RuntimeOrchestrator } from "../runtime-orchestrator.js";
import type { ValidationContext } from "../../../core/schema/contracts.js";
import type { ValidationPipeline, ValidationPipelineResult } from "../../../validation/core/validation-pipeline.js";
import type { PathValidationRuns } from "../path-validation-runs.js";
import type { FormulaErrorPolicy } from "../../../core/expressions/expression.js";
import {
  FOLD_UNSETTLED_CODE,
  FORMULA_INVALID_CODE,
  MAP_UNSETTLED_CODE,
  isBlocking,
  isFoldUnsettled,
  normalizedValuePath,
  toFormError
} from "./runtime-error-codes.js";

/** What one validation run covers ({@link FormValidation.runValidation}). */
export interface RunValidationOptions {
  keep?: (componentId: string) => boolean;
  within?: ReadonlySet<string>;
  /**
   * One collection entry's answers (`items[1]`): only the errors on its value paths are found,
   * and they replace only the stored ones there that `keep` accepts.
   */
  entry?: string;
  idPrefix?: string;
  foldCheck?: boolean;
  stale?: () => boolean;
  /** The submission's own check: its hooks count as ones the submission waits on. */
  forSubmit?: boolean;
}

/** One check of a single value path, as {@link FormValidation.checkPath} hands it to its commit. */
interface PathCheck {
  result: ValidationPipelineResult;
  state: FormState;
  context: ValidationContext;
  own: ValidationResult["errors"];
}

/** What {@link FormValidation} reads of the runtime it serves. */
export interface FormValidationHost {
  form: FormDefinition;
  eventBus: EventBus;
  stateStore: FormStateStore;
  errorStore: ErrorStore;
  orchestrator: RuntimeOrchestrator;
  collectionRuntime: CollectionRuntime;
  journeyNavigation: JourneyNavigation;
  pathRuns: PathValidationRuns;
  attempts: ValidationAttempts;
  serverErrors: ServerErrors;
  validationContexts: ValidationContexts;
  formulaPolicy: FormulaErrorPolicy;
  /** The most rows a collection may hold. */
  rowsCapValue: number;
  /** The hooks as they stand: the installed plugins' are merged in after construction. */
  hooks: () => FormHooks;
  /** The pipeline as it stands: the installed plugins' validators are added after construction. */
  validationPipeline: () => ValidationPipeline;
  /** Recomputes the effective state from the latest values. */
  recompute: () => void;
  /** Runs a host callback, counted as one a submission in flight waits on when `counted`. */
  hostCallback: <T>(counted: boolean, hooks: readonly unknown[] | undefined, run: () => Promise<T>) => Promise<T>;
  /** Whether an error passes the hidden-validation and hidden-required policy. */
  errorPassesHiddenPolicy: (error: ValidationResult["errors"][number]) => boolean;
  /** Announces the store as it stands, after a check changed it outside a whole-form run. */
  publishStoredErrors: () => void;
  /** The component a value path belongs to. */
  componentIdForValuePath: (path: string) => string | undefined;
}

/** The validation runs of one runtime. */
export class FormValidation {
  private readonly host: FormValidationHost;

  constructor(host: FormValidationHost) {
    this.host = host;
  }

  /**
   * One validation run: the whole pipeline over the current answers, the hidden-validation
   * and hidden-required policy applied, then — with `keep` — narrowed to the components it
   * accepts. The result replaces the stored errors, or with `within` only those on its
   * components, bar the ones a server reported on answers not changed since.
   *
   * With `foldCheck` (a whole-form run, a journey page's), a fold that did not settle adds one
   * blocking form-level `fold.unsettled`: with no one submittable view there is
   * nothing to judge the answers by, and the kernel, handed the last pass's view, may well
   * settle somewhere else — so a submit refuses before the sandbox and the envelope, and
   * Continue refuses on every page. A steps container's scoped run is left as it was.
   */
  public async runValidation(options: RunValidationOptions): Promise<ReturnType<ErrorStore["listAll"]>> {
    const progress = { started: false };
    try {
      return await this.runValidationOnce(options, progress);
    } catch (thrown) {
      // A run that threw after it started says so, so whatever marked the form busy can stop.
      if (progress.started) {
        this.publishValidationFailed(thrown);
      }
      throw thrown;
    }
  }

  /** `VALIDATION_FAILED` for a run that threw after its `VALIDATION_STARTED`. */
  private publishValidationFailed(thrown: unknown, paths?: string[]): void {
    this.host.eventBus.publish({
      id: "validation_failed",
      type: FormEventType.VALIDATION_FAILED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id,
      data: {
        message: thrown instanceof Error ? thrown.message : String(thrown),
        ...(paths ? { paths } : {})
      } satisfies ValidationFailedEventData
    });
  }

  private async runValidationOnce(
    options: RunValidationOptions,
    progress: { started: boolean }
  ): Promise<ReturnType<ErrorStore["listAll"]>> {
    // Ensure effective state reflects the latest values before enforcing hidden policy.
    this.host.recompute();
    const state = this.host.stateStore.snapshot();
    const context = this.host.validationContexts.of(state);
    // A path checked on its own after this point (`validatePath`) is judged on newer answers than
    // this run's: what such a check says stands, and this run leaves that path's errors alone.
    const checkedMark = this.host.pathRuns.mark();

    this.host.eventBus.publish({
      id: "validation_started",
      type: FormEventType.VALIDATION_STARTED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id
    });
    progress.started = true;

    // Hooks run before staged validators so hosts can inject/normalize context.
    await this.host.hostCallback(options.forSubmit === true, this.host.hooks().beforeValidation, () =>
      runHookSeries(this.host.hooks().beforeValidation ?? [], {
        values: context.values,
        validationContext: context
      })
    );

    const filteredErrors = await this.validationErrors(context, state, { ...options, trackPending: true });
    if (options.stale?.() === true) {
      return this.host.errorStore.listAll();
    }
    const result: ValidationResult = { errors: filteredErrors };

    // Error ids are runtime-scoped; canonical comparison uses code/path/stage.
    const stored = result.errors.map((error, index) =>
      toFormError(error, `${error.stage}_${options.idPrefix ?? ""}${index}`)
    );
    const newer = [...this.host.pathRuns.takenSince(checkedMark)];
    const onNewer = (error: FormError): boolean =>
      newer.some((key) => this.host.serverErrors.errorIsOnPath(error, key));
    const written = newer.length > 0 ? stored.filter((error) => !onNewer(error)) : stored;
    const within = options.within;
    const entry = options.entry;
    if (entry !== undefined) {
      // One entry's run: its errors take the place of the ones stored on its paths, and every
      // other error stands where it was, the same step's in the other entries among them.
      const keep = options.keep;
      this.host.errorStore.replaceAround(
        (error) =>
          !onNewer(error) &&
          error.path !== undefined &&
          inEntry(stringifyComponentPath(error.path), entry) &&
          (keep === undefined || (error.componentId !== undefined && keep(error.componentId))) &&
          !this.host.serverErrors.serverErrorStands(error, state.values),
        written
      );
    } else if (within) {
      this.host.errorStore.replaceWhere(
        (error) =>
          !onNewer(error) &&
          (isFoldUnsettled(error) ||
            (error.componentId !== undefined &&
              within.has(error.componentId) &&
              !this.host.serverErrors.serverErrorStands(error, state.values))),
        written
      );
    } else if (newer.length > 0) {
      // What the newer checks found keeps its field's place among the run's errors (form order).
      this.host.errorStore.replaceAround((error) => !onNewer(error), written);
    } else {
      this.host.errorStore.setAll(stored);
    }
    const all = this.host.errorStore.listAll();
    this.host.stateStore.setValidity(!all.some(isBlocking));
    this.host.stateStore.markValidated();

    await this.host.hostCallback(options.forSubmit === true, this.host.hooks().afterValidation, () =>
      runHookSeries(this.host.hooks().afterValidation ?? [], {
        values: context.values,
        validationContext: context,
        result
      })
    );

    this.host.eventBus.publish({
      id: "validation_completed",
      type: FormEventType.VALIDATION_COMPLETED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id,
      data: { errorCount: result.errors.length }
    });

    this.host.eventBus.publish({
      id: "errors_changed",
      type: FormEventType.ERRORS_CHANGED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id,
      data: { errorCount: all.length }
    });

    if (options.forSubmit === true && newer.length > 0) {
      // The submission decides on the answers it validated and sends, whatever a newer check
      // left shown on the paths it judged after them.
      return [...this.host.errorStore.listAll().filter((error) => !onNewer(error)), ...stored.filter(onNewer)];
    }
    return this.host.errorStore.listAll();
  }

  /**
   * What one validation run finds, before anything is stored: the pipeline over `context`, the
   * running presentation's own fields, the hidden-validation / hidden-required policy, `keep`,
   * and with `foldCheck` the form-level errors of a fold, a rule or a mapping that did not
   * settle. Writes nothing and fires nothing: `runValidation` stores and announces it,
   * `checkValues` only reports it.
   */
  public async validationErrors(
    context: FieldConstraintsContext,
    state: FormState,
    options: { keep?: (componentId: string) => boolean; entry?: string; foldCheck?: boolean; trackPending?: boolean }
  ): Promise<ValidationResult["errors"]> {
    // A run that stores what it finds marks the paths its async stages declare pending while
    // they run (`checkValues` only reports, and marks nothing).
    const formRun = options.trackPending === true ? this.host.pathRuns.formRun() : undefined;
    let raw: ValidationResult;
    try {
      raw = (await this.host.validationPipeline().run(context, formRun ? { onStage: formRun.onStage } : {})).merged;
    } finally {
      formRun?.end();
    }
    // The running presentation's own fields, after the pipeline and apart from it: the
    // journey engine's own-field stage, nothing without a presentation.
    // A journey page's own fields are worded from the definition's map too and from
    // the host's catalog, as the form's own fields are.
    const ownErrors = await this.host.journeyNavigation.ownFieldErrors({
      ...state,
      ...(context.translations !== undefined ? { translations: context.translations } : {}),
      ...(context.catalog !== undefined ? { catalog: context.catalog } : {})
    });
    // Enforce hidden-validation / hidden-required policy from effective state.
    const policed = [...raw.errors, ...ownErrors].filter((error) => this.host.errorPassesHiddenPolicy(error));
    const keep = options.keep;
    const entry = options.entry;
    const filteredErrors = policed.filter((error) => {
      if (keep && (error.componentId === undefined || !keep(error.componentId))) {
        return false;
      }
      const path = entry !== undefined ? normalizedValuePath(error.path) : undefined;
      return entry === undefined || (path !== undefined && inEntry(path, entry));
    });
    if (options.foldCheck === true && !this.host.orchestrator.lastFoldConverged()) {
      // No componentId: nothing the hidden policy or a page's scope reads can drop it.
      filteredErrors.push({ code: FOLD_UNSETTLED_CODE, stage: "state", source: "client", severity: "error" });
    }
    if (options.foldCheck === true && this.host.formulaPolicy === "fail") {
      // A plugin function that threw while a rule was evaluated: the rule read nothing, which
      // hides a field or drops a requirement. Under `fail` that refuses, naming the rule, as the
      // sandbox's run does and as a formula that does not parse does at construction.
      for (const failure of this.host.orchestrator.ruleFailures()) {
        filteredErrors.push({
          code: FORMULA_INVALID_CODE,
          stage: "definition",
          source: "client",
          severity: "error",
          parameters: {
            where: failure.where,
            message: `function "${failure.name}" threw${failure.message !== "" ? `: ${failure.message}` : ""}`,
            function: failure.name
          }
        });
      }
    }
    if (options.foldCheck === true && !this.host.orchestrator.lastMappingsSettled()) {
      // The worked-out values did not settle: there is no one value to submit.
      filteredErrors.push({ code: MAP_UNSETTLED_CODE, stage: "state", source: "client", severity: "error" });
    }
    return filteredErrors;
  }

  /**
   * One check of the value path `path` under the path's token — what a check of one field as it
   * is left runs on: the current answers recomputed, the pipeline's `runFor` over them with the
   * run's abort `signal` in the context, the path pending while an async stage declaring it runs.
   * A newer check of the same path makes this one stale: its signal aborts, and `commit` is never
   * called. Otherwise `commit` is handed the pipeline's result, the state it judged and the
   * context, synchronously, while the run still holds the token; writing the errors is the
   * commit's. The check stays in flight until it settles, so `submit()` and a journey's
   * Continue wait for it. With `ownFields` (a path of the running presentation's own fields)
   * the presentation's own-field errors are judged too, apart from the pipeline, as a
   * whole-form run does; they come back as `own`.
   *
   * Answers written some other way while the check runs (a host's or an agent's `setValue`, a
   * row removed or moved) take no token, so the check is also dropped — `commit` not called —
   * when the answer at the path, or for a collection's entry the entry at that index, is no
   * longer the one it judged: its verdict is about an answer that is not there any more.
   */
  private checkPath(
    path: string,
    commit: (outcome: PathCheck) => void,
    options: { ownFields?: boolean } = {}
  ): Promise<PathRunOutcome<PathCheck>> {
    const key = stringifyComponentPath(parseComponentPath(path));
    let judgedEntries: string[] = [];
    return this.host.pathRuns.run(
      key,
      async (run): Promise<PathCheck> => {
        this.host.recompute();
        const state = this.host.stateStore.snapshot();
        judgedEntries = this.entriesHolding(key);
        const context: FieldConstraintsContext = { ...this.host.validationContexts.of(state), signal: run.signal };
        const result = await this.host.validationPipeline().runFor(context, key, { onStage: run.onStage });
        const own =
          options.ownFields === true
            ? await this.host.journeyNavigation.ownFieldErrors({
                ...state,
                ...(context.translations !== undefined ? { translations: context.translations } : {}),
                ...(context.catalog !== undefined ? { catalog: context.catalog } : {})
              })
            : [];
        return { result, state, context, own };
      },
      (check) => {
        const now = this.host.stateStore.readView().values;
        if (
          !sameAnswer(kernelOwn(now, key), kernelOwn(check.state.values, key)) ||
          !sameAnswer(this.entriesHolding(key), judgedEntries)
        ) {
          return;
        }
        commit(check);
      }
    );
  }

  /**
   * The entries a value path lies in, as `collection#entry key`: `items[1].sku` names
   * whichever entry is second now, and its key tells it apart from the one that moved up into its
   * place. Empty for a path in no collection.
   */
  private entriesHolding(key: string): string[] {
    const out: string[] = [];
    for (const collectionPath of this.host.collectionRuntime.collections.keys()) {
      const entry = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
      if (entry !== undefined) {
        out.push(`${collectionPath}#${this.host.collectionRuntime.rowKeys(collectionPath)[entry.index] ?? ""}`);
      }
    }
    return out;
  }

  /**
   * Checks the answer at the value path `path` as it is committed (the leave-field check): what
   * the path's own stages find replaces what was shown on that path, and nothing else moves.
   *
   * Whether it checks at all follows the form root's `configuration.validateOn`. With
   * `"commitAfterError"` (the default) it checks when the path already shows an error — the
   * server's included — or when the person already tried to go on from it (a submit, or the
   * Continue of the journey page or the steps container the field is on); never on first blur.
   * With `"submit"` it checks nothing. Skipped, it returns the stored errors as they stand.
   *
   * It runs the deterministic stages and the async stages that declare the path
   * ({@link ValidationPipeline.runFor}), under the path's token: a newer check of the same path
   * aborts this one and this one's errors are dropped, and `submit()` and a journey's Continue
   * wait for it. Only errors whose `FormError.path` is `path` are replaced — `items[1].sku`
   * leaves `items[0].sku` alone, and no error is picked by component id. An error the host's
   * server reported on this path stands while its answers are the ones it was reported against,
   * and goes with the first check after they change, in a single-page form and a journey alike.
   * `beforeValidation` and `afterValidation` do not run (they belong to `validate` and
   * `submit`); `VALIDATION_STARTED` and `VALIDATION_COMPLETED` carry `paths: [path]`, and
   * `VALIDATION_COMPLETED` is not published for a check a newer one replaced, nor for one whose
   * answer was replaced some other way while it ran (a draft loaded, a row removed or moved, a
   * host's `setValue`): such a check writes nothing.
   */
  public async validatePath(path: string): Promise<ReturnType<ErrorStore["listAll"]>> {
    const key = stringifyComponentPath(parseComponentPath(path));
    if (!this.checksOnCommit(key)) {
      return this.host.errorStore.listAll();
    }
    this.host.eventBus.publish({
      id: "validation_started",
      type: FormEventType.VALIDATION_STARTED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id,
      data: { paths: [key] } satisfies ValidationStartedEventData
    });
    try {
      await this.checkPathAndStore(key);
    } catch (thrown) {
      this.publishValidationFailed(thrown, [key]);
      throw thrown;
    }
    return this.host.errorStore.listAll();
  }

  /** {@link validatePath}'s check of `key` and, while it is current, its write. */
  private async checkPathAndStore(key: string): Promise<void> {
    await this.checkPath(
      key,
      ({ result, state, own }) => {
        const found = [...result.merged.errors, ...own].filter(
          (error) => normalizedValuePath(error.path) === key && this.host.errorPassesHiddenPolicy(error)
        );
        const stored = found.map((error, index) => toFormError(error, `${error.stage}_${key}_${index}`));
        // In place: the field keeps its place in `errors()` and so in the summary (form order).
        this.host.errorStore.replaceInPlace(
          (error) =>
            this.host.serverErrors.errorIsOnPath(error, key) &&
            !this.host.serverErrors.serverErrorStands(error, state.values),
          stored
        );
        this.host.eventBus.publish({
          id: "validation_completed",
          type: FormEventType.VALIDATION_COMPLETED,
          timestamp: Date.now(),
          source: "validation",
          formId: this.host.form.id,
          data: { errorCount: stored.length, paths: [key] } satisfies ValidationCompletedEventData
        });
        this.host.publishStoredErrors();
      },
      { ownFields: this.host.orchestrator.isPresentationKey(key) }
    );
  }

  /** Whether a committed answer at `key` is checked now: the form's `validateOn`, then an error shown or a go-on attempted. */
  private checksOnCommit(key: string): boolean {
    if (readValidateOnSetting(this.host.form.root.configuration) === "submit") {
      return false;
    }
    if (this.host.attempts.submitBegun) {
      return true;
    }
    return (
      this.host.attempts.covers(key, this.host.componentIdForValuePath(key)) ||
      this.host.errorStore.listAll().some((error) => this.host.serverErrors.errorIsOnPath(error, key))
    );
  }

  /** A path's pending flag flipped: into the state, then announced. */
  public pendingChanged(path: string, pending: boolean): void {
    if (!this.host.stateStore.setPending(path, pending)) {
      return;
    }
    const data: ValidationPendingChangedEventData = {
      path,
      pending,
      paths: [...(this.host.stateStore.readView().validation.pending ?? [])]
    };
    this.host.eventBus.publish({
      id: `validation_pending_changed_${path}`,
      type: FormEventType.VALIDATION_PENDING_CHANGED,
      timestamp: Date.now(),
      source: "validation",
      formId: this.host.form.id,
      data
    });
  }
}
