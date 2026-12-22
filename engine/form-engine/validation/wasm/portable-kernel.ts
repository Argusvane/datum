import type { FormulaErrorPolicy } from "../../core/expressions/expression.js";
import type { FormulaFunctionSignature, FormulaProblem } from "../../core/expressions/formula-types.js";
import {
  COMPILE_FUNCTIONS,
  kernelFormulaPolicy,
  kernelProblemRunsOnServer,
  kernelComponentTooDeep,
  kernelComponentTreeFault,
  kernelMaxComponentDepth
} from "../../core/expressions/compile.js";
import {
  FORMULA_FUNCTIONS,
  kernelBuiltInFunctionSignatures,
  kernelParseFormula
} from "../../core/expressions/formula.js";
import {
  INSPECT_FUNCTIONS,
  kernelInspectDefinition,
  kernelRedactSecretProblems,
  type DefinitionInspectResponse
} from "../../core/expressions/inspect.js";
import { STRUCTURE_FUNCTIONS, kernelStructureLimits } from "../../core/expressions/definition-structure.js";
import { COMPONENT_KIND_FUNCTIONS, kernelKindBase } from "../../core/schema/component-kinds.js";
import type { ComponentNode, FormDefinition } from "../../core/schema/types.js";
import type {
  ValidationContext,
  ValidationLog,
  ValidationLogEntry,
  ValidationLogLevel,
  ValidationLogThreshold,
  ValidationResult
} from "../../core/schema/contracts.js";
import type { Journey } from "../../core/schema/journey.js";
import { ANSWER_KIND_FUNCTIONS, kernelIsDateAnswer } from "../../core/schema/answer-kinds.js";
import { FORM_TEST_PARSE_FUNCTIONS } from "../../core/form-tests/form-test-parse.js";
import { FORM_TEST_RUN_FUNCTIONS } from "../../core/form-tests/form-test-run.js";
// The path engine is read by the server's fold (`kernel/fold.ts`) and the `test` op's
// reachability checks (`kernel/form-test-server.ts`, `kernel/form-test-op.ts`); here only its
// list is spliced. What a form without a journey reads comes from the shared helpers.
import { JOURNEY_PATH_FUNCTIONS } from "../../core/journey/journey-path.js";
import { computeEffectiveNodeState, type EffectiveNodeState } from "../../core/state/effective-state.js";
import { SEMANTIC_STATE_FUNCTIONS } from "../../core/state/semantic-state.js";
import {
  SUBMITTABLE_FOLD_FUNCTIONS,
  kernelOwn,
  kernelEntryKeyParts,
  kernelFoldJudgedAt,
  kernelRecord,
  type KernelFoldResult
} from "../../core/state/submittable-fold.js";
import { EXPRESSION_EVALUATOR_FUNCTIONS, kernelExprPluginProblem } from "../../core/rules/evaluator/evaluator.js";
import { CALCULATION_CYCLE_FUNCTIONS } from "../../core/rules/dependencies/calculation-cycle.js";
import { TEXT_FUNCTIONS } from "../../core/rules/evaluator/functions-text.js";
import { NUMBER_FUNCTIONS } from "../../core/rules/evaluator/functions-number.js";
import { LIST_FUNCTIONS } from "../../core/rules/evaluator/functions-list.js";
import { DATE_FUNCTIONS } from "../../core/rules/evaluator/functions-date.js";
import {
  PORTABLE_OPTIONS_FUNCTIONS,
  kernelCheckOptions,
  kernelOptionQuestions,
  type KernelOptionSnapshot
} from "./portable-options.js";
import {
  kernelSortKeys,
  kernelStableStringify,
  kernelUtf8Binary,
  kernelSha256Hex,
  kernelDocumentDigest,
  KERNEL_SERIALIZATION_FUNCTIONS
} from "./kernel/serialization.js";
export { kernelSortKeys, kernelStableStringify, kernelUtf8Binary, kernelSha256Hex, kernelDocumentDigest };
import {
  kernelKindsSlot,
  kernelCreateLog,
  kernelFinishLog,
  kernelFrozenCopy,
  kernelValidatorErrorsCopy,
  kernelValidatorFault,
  KERNEL_RUN_RECORD_FUNCTIONS
} from "./kernel/run-records.js";
export {
  kernelKindsSlot,
  kernelCreateLog,
  kernelFinishLog,
  kernelFrozenCopy,
  kernelValidatorErrorsCopy,
  kernelValidatorFault
};
import {
  kernelCreatePreparedCache,
  kernelPrepareDefinition,
  kernelPreparedKey,
  kernelPreparedLookup,
  kernelPreparedStore,
  kernelPreparedIsolate,
  kernelPreparedGet,
  KERNEL_PREPARED_FUNCTIONS,
  type KernelPrepared,
  type KernelPreparedEntry,
  type KernelPreparedCache
} from "./kernel/prepared.js";
export {
  kernelCreatePreparedCache,
  kernelPrepareDefinition,
  kernelPreparedKey,
  kernelPreparedLookup,
  kernelPreparedStore,
  kernelPreparedIsolate,
  kernelPreparedGet,
  type KernelPrepared,
  type KernelPreparedEntry,
  type KernelPreparedCache
};
import {
  kernelConfigurationOf,
  kernelIsDataScopeContainer,
  kernelIsValidDataKey,
  kernelDataKeyOf,
  kernelCollectionPathOf,
  kernelGridCopy,
  kernelDataGridNeedsNormal,
  kernelNormalizeDataGrid,
  kernelDataGridsPending,
  kernelNormalizeDataGrids,
  kernelDataGridRowsCap,
  kernelRowsCap,
  kernelDataGridRowBounds,
  kernelResolveDataGridRowBounds,
  kernelValuePaths,
  kernelKnownKeyShapes,
  kernelKnownValuePaths,
  kernelKeyShape,
  kernelKeyShapeOnce,
  kernelDefinesKey,
  kernelNormalizePath,
  kernelRowListPaths,
  kernelContainerKeys,
  kernelFlattenRows,
  kernelPartitionValues,
  kernelSanitizeValues,
  kernelTreeIndex,
  kernelClaimsData,
  kernelComponentIdsByPath,
  kernelValueIndex,
  kernelDefinitionPaths,
  KERNEL_DATA_SCOPE_FUNCTIONS,
  type KernelKeyMemo
} from "./kernel/data-scope.js";
export {
  kernelConfigurationOf,
  kernelIsDataScopeContainer,
  kernelIsValidDataKey,
  kernelDataKeyOf,
  kernelCollectionPathOf,
  kernelGridCopy,
  kernelDataGridNeedsNormal,
  kernelNormalizeDataGrid,
  kernelDataGridsPending,
  kernelNormalizeDataGrids,
  kernelDataGridRowsCap,
  kernelRowsCap,
  kernelDataGridRowBounds,
  kernelResolveDataGridRowBounds,
  kernelValuePaths,
  kernelKnownKeyShapes,
  kernelKnownValuePaths,
  kernelKeyShape,
  kernelKeyShapeOnce,
  kernelDefinesKey,
  kernelNormalizePath,
  kernelRowListPaths,
  kernelContainerKeys,
  kernelFlattenRows,
  kernelPartitionValues,
  kernelSanitizeValues,
  kernelTreeIndex,
  kernelClaimsData,
  kernelComponentIdsByPath,
  kernelValueIndex,
  kernelDefinitionPaths,
  type KernelKeyMemo
};
import {
  kernelIsSafeSegment,
  kernelTranslationLocaleKey,
  kernelTranslationText,
  kernelCatalogText,
  kernelResolveText,
  kernelCompilePattern,
  kernelReadLengthLimits,
  kernelCountCharacters,
  kernelReadAcceptTokens,
  kernelReadFileLimits,
  kernelFileAttachments,
  kernelMatchesAccept,
  kernelBase64DecodedLength,
  kernelErrorCap,
  kernelFormatFileSize,
  kernelRowFields,
  kernelRowKeyParts,
  kernelRowIndexes,
  kernelRowValues,
  kernelRunFieldConstraints,
  KERNEL_FIELD_CONSTRAINT_FUNCTIONS,
  type KernelTextAddress
} from "./kernel/field-constraints.js";
export {
  kernelIsSafeSegment,
  kernelTranslationLocaleKey,
  kernelTranslationText,
  kernelCatalogText,
  kernelResolveText,
  kernelCompilePattern,
  kernelReadLengthLimits,
  kernelCountCharacters,
  kernelReadAcceptTokens,
  kernelReadFileLimits,
  kernelFileAttachments,
  kernelMatchesAccept,
  kernelBase64DecodedLength,
  kernelErrorCap,
  kernelFormatFileSize,
  kernelRowFields,
  kernelRowKeyParts,
  kernelRowIndexes,
  kernelRowValues,
  kernelRunFieldConstraints,
  type KernelTextAddress
};
import {
  kernelMarkRule,
  kernelRuleContext,
  kernelResolveSemanticState,
  kernelRuleRequired,
  kernelRuleValid,
  kernelRuleRowBound,
  kernelCollectionOwners,
  kernelRecomputeCalculations,
  kernelRecordCalculationReads,
  kernelCalculationReadsKey,
  kernelLockedAnswers,
  kernelUnownedRuleReads,
  KERNEL_RULE_FUNCTIONS
} from "./kernel/rules.js";
export {
  kernelMarkRule,
  kernelRuleContext,
  kernelResolveSemanticState,
  kernelRuleRequired,
  kernelRuleValid,
  kernelRuleRowBound,
  kernelCollectionOwners,
  kernelRecomputeCalculations,
  kernelRecordCalculationReads,
  kernelCalculationReadsKey,
  kernelLockedAnswers,
  kernelUnownedRuleReads
};
import {
  kernelClientDerived,
  kernelPageComponentIds,
  kernelJourneyClockPages,
  kernelFoldSubmission,
  kernelIsPresentationNode,
  kernelIsJourney,
  kernelErrorPassesFold,
  KERNEL_FOLD_FUNCTIONS,
  type KernelSubmissionFold
} from "./kernel/fold.js";
export {
  kernelClientDerived,
  kernelPageComponentIds,
  kernelJourneyClockPages,
  kernelFoldSubmission,
  kernelIsPresentationNode,
  kernelIsJourney,
  kernelErrorPassesFold,
  type KernelSubmissionFold
};
import {
  kernelFormTestServerIndex,
  kernelFormTestServerComponentIdOf,
  kernelFormTestServerAnswers,
  kernelFormTestServerPut,
  kernelFormTestServerHostValue,
  kernelFormTestServerAnswerFor,
  kernelFormTestServerNotScalar,
  kernelFormTestServerRowNotScalar,
  kernelFormTestServerOffered,
  kernelFormTestServerRowAnswers,
  kernelFormTestServerRowsOf,
  kernelFormTestServerWrite,
  kernelFormTestServerAddRow,
  kernelFormTestServerRemoveRow,
  kernelFormTestServerInitialRows,
  kernelFormTestServerSeedRows,
  kernelFormTestServerRowLimit,
  kernelFormTestServerRowRoom,
  kernelFormTestServerAllows,
  kernelFormTestServerRowRefusal,
  kernelFormTestServerRevealPage,
  kernelFormTestServerOnReview,
  kernelFormTestServerValues,
  kernelFormTestServerRowCounts,
  kernelFormTestServerBlocking,
  kernelFormTestServerAnyBlocking,
  kernelFormTestServerPageErrors,
  kernelFormTestServerKeepShown,
  kernelFormTestServerShownBlocks,
  kernelFormTestServerSelectJourney,
  kernelFormTestServerPageOrder,
  kernelFormTestServerPage,
  kernelFormTestServerDeferred,
  kernelFormTestServerReconcile,
  kernelFormTestServerNextPage,
  kernelFormTestServerBackPage,
  kernelFormTestServerComplete,
  kernelFormTestServerReturning,
  kernelFormTestServerMove,
  kernelFormTestServerPageOf,
  kernelFormTestServerChange,
  kernelFormTestServerFoldValues,
  kernelFormTestServerEvaluation,
  kernelFormTestServerRequired,
  kernelFormTestServerEffective,
  kernelFormTestServerSkipReason,
  kernelFormTestServerMark,
  kernelFormTestServerReadId,
  kernelFormTestServerMarkUnder,
  kernelFormTestServerCloseReads,
  kernelFormTestServerReadsReason,
  kernelFormTestServerMarkTrace,
  kernelFormTestServerMarkPage,
  kernelFormTestServerCanRefuse,
  kernelFormTestServerUnreplayable,
  kernelFormTestServerVerdictReason,
  kernelFormTestServerSnapshotError,
  FORM_TEST_KERNEL_DRIVER_FUNCTIONS,
  type FormTestServerIndex,
  type FormTestServerAnswers,
  type FormTestServerNavigation
} from "./kernel/form-test-server.js";
export {
  kernelFormTestServerIndex,
  kernelFormTestServerComponentIdOf,
  kernelFormTestServerAnswers,
  kernelFormTestServerPut,
  kernelFormTestServerHostValue,
  kernelFormTestServerAnswerFor,
  kernelFormTestServerNotScalar,
  kernelFormTestServerRowNotScalar,
  kernelFormTestServerOffered,
  kernelFormTestServerRowAnswers,
  kernelFormTestServerRowsOf,
  kernelFormTestServerWrite,
  kernelFormTestServerAddRow,
  kernelFormTestServerRemoveRow,
  kernelFormTestServerInitialRows,
  kernelFormTestServerSeedRows,
  kernelFormTestServerRowLimit,
  kernelFormTestServerRowRoom,
  kernelFormTestServerAllows,
  kernelFormTestServerRowRefusal,
  kernelFormTestServerRevealPage,
  kernelFormTestServerOnReview,
  kernelFormTestServerValues,
  kernelFormTestServerRowCounts,
  kernelFormTestServerBlocking,
  kernelFormTestServerAnyBlocking,
  kernelFormTestServerPageErrors,
  kernelFormTestServerKeepShown,
  kernelFormTestServerShownBlocks,
  kernelFormTestServerSelectJourney,
  kernelFormTestServerPageOrder,
  kernelFormTestServerPage,
  kernelFormTestServerDeferred,
  kernelFormTestServerReconcile,
  kernelFormTestServerNextPage,
  kernelFormTestServerBackPage,
  kernelFormTestServerComplete,
  kernelFormTestServerReturning,
  kernelFormTestServerMove,
  kernelFormTestServerPageOf,
  kernelFormTestServerChange,
  kernelFormTestServerFoldValues,
  kernelFormTestServerEvaluation,
  kernelFormTestServerRequired,
  kernelFormTestServerEffective,
  kernelFormTestServerSkipReason,
  kernelFormTestServerMark,
  kernelFormTestServerReadId,
  kernelFormTestServerMarkUnder,
  kernelFormTestServerCloseReads,
  kernelFormTestServerReadsReason,
  kernelFormTestServerMarkTrace,
  kernelFormTestServerMarkPage,
  kernelFormTestServerCanRefuse,
  kernelFormTestServerUnreplayable,
  kernelFormTestServerVerdictReason,
  kernelFormTestServerSnapshotError,
  FORM_TEST_KERNEL_DRIVER_FUNCTIONS,
  type FormTestServerIndex,
  type FormTestServerAnswers,
  type FormTestServerNavigation
};
import {
  kernelFormTestOpMaxBytes,
  kernelFormTestOpMaxScenarios,
  kernelFormTestOpMaxSteps,
  kernelFormTestOpUtf8Bytes,
  kernelFormTestOpEntries,
  kernelFormTestOpProblem,
  kernelFormTestOpParse,
  kernelFormTestOpMessagesEn,
  kernelFormTestOpEngineCodes,
  kernelFormTestOpHostWordedCodes,
  kernelFormTestOpDefaultMessage,
  kernelFormTestOpParameterless,
  kernelFormTestOpInterpolate,
  kernelFormTestOpOwnMessages,
  kernelFormTestOpCatalogs,
  kernelFormTestOpCatalogsFor,
  kernelFormTestOpMessage,
  kernelFormTestOpLocales,
  kernelFormTestOpFinite,
  kernelFormTestOpLayoutUsable,
  kernelFormTestOpEvaluable,
  kernelFormTestOpLayout,
  kernelFormTestOpWire,
  kernelFormTestOpShare,
  kernelFormTestOpState,
  kernelFormTestOpRun,
  kernelFormTestOpCurrent,
  kernelFormTestOpAnswersChanged,
  kernelFormTestOpCheckPage,
  kernelFormTestOpFold,
  kernelFormTestOpRowBounds,
  kernelFormTestOpStart,
  kernelFormTestOpPerform,
  kernelFormTestOpSnapshot,
  kernelFormTestOpOutcome,
  kernelFormTestOpThrown,
  kernelFormTestOpScenario,
  kernelFormTestOp,
  KERNEL_FORM_TEST_OP_FUNCTIONS,
  type FormTestOpSource,
  type FormTestOpShared,
  type FormTestOpState
} from "./kernel/form-test-op.js";
export {
  kernelFormTestOpMaxBytes,
  kernelFormTestOpMaxScenarios,
  kernelFormTestOpMaxSteps,
  kernelFormTestOpUtf8Bytes,
  kernelFormTestOpEntries,
  kernelFormTestOpProblem,
  kernelFormTestOpParse,
  kernelFormTestOpMessagesEn,
  kernelFormTestOpEngineCodes,
  kernelFormTestOpHostWordedCodes,
  kernelFormTestOpDefaultMessage,
  kernelFormTestOpParameterless,
  kernelFormTestOpInterpolate,
  kernelFormTestOpOwnMessages,
  kernelFormTestOpCatalogs,
  kernelFormTestOpCatalogsFor,
  kernelFormTestOpMessage,
  kernelFormTestOpLocales,
  kernelFormTestOpFinite,
  kernelFormTestOpLayoutUsable,
  kernelFormTestOpEvaluable,
  kernelFormTestOpLayout,
  kernelFormTestOpWire,
  kernelFormTestOpShare,
  kernelFormTestOpState,
  kernelFormTestOpRun,
  kernelFormTestOpCurrent,
  kernelFormTestOpAnswersChanged,
  kernelFormTestOpCheckPage,
  kernelFormTestOpFold,
  kernelFormTestOpRowBounds,
  kernelFormTestOpStart,
  kernelFormTestOpPerform,
  kernelFormTestOpSnapshot,
  kernelFormTestOpOutcome,
  kernelFormTestOpThrown,
  kernelFormTestOpScenario,
  kernelFormTestOp,
  type FormTestOpSource,
  type FormTestOpShared,
  type FormTestOpState
};

/**
 * The portable validation kernel — the "core WASM".
 *
 * Everything in this module, and in the modules under `kernel/` it is written across, runs in
 * two places from the same source: directly in-process (the reference
 * `InProcessWasmHostAdapter`, `in-process-host.ts`) and inside a QuickJS/WASM sandbox, where the
 * QuickJS adapter splices these functions' `Function.prototype.toString()` output into one
 * evaluated program. That dual life imposes hard constraints on every one of those files:
 *
 * - **Runtime imports only of spliced functions.** Type-only imports are erased and safe. A
 *   value import is allowed only for a function that is itself spliced into the program — the
 *   engine modules the kernel shares with the browser runtime: the expression
 *   evaluator (`core/rules/evaluator/evaluator.ts`), the semantic-state readers
 *   (`core/state/semantic-state.ts`), `computeEffectiveNodeState`, the submittable fold
 *   (`core/state/submittable-fold.ts`), the journey path engine
 *   (`core/journey/journey-path.ts`) and its shared helpers (`core/journey/journey-shared.ts`,
 *   spliced through the path engine's list), the number and date predicates
 *   (`core/schema/answer-kinds.ts`) and, for the `test` op, the form-test
 *   parser and judge (`core/form-tests/`). Each follows these same rules and lists its functions
 *   for {@link PORTABLE_KERNEL_FUNCTIONS}; anything else imported would leave a dangling
 *   reference inside the sandbox.
 * - **Top-level `function` declarations only** (no arrow consts, no classes) so hoisting makes
 *   composition order-irrelevant and every cross-reference resolves by declared name.
 * - **Kernel functions may reference only each other and standard globals** (`JSON`,
 *   `Object`, `Array`, `RegExp`) — no module constants. Every function any of them references
 *   must be listed in {@link PORTABLE_KERNEL_FUNCTIONS} or the sandbox program will not
 *   evaluate, and every name there is unique and prefixed (`kernel*`, `journey*`), so splicing
 *   several modules into one scope cannot shadow anything.
 * - **No locale-sensitive or nondeterministic APIs** — key ordering uses code-unit
 *   comparison, never `localeCompare` (ICU collation differs between QuickJS and V8, and the
 *   ABI requires byte-identical serialization from every host).
 * - **No inherited members read as data.** Records keyed by component ids or submitted keys
 *   are built without a prototype (`Object.create(null)`), and records handed in are read
 *   through `kernelOwn`, so a key such as `constructor`, `toString` or `__proto__` behaves like
 *   any other. What leaves the kernel — the values validators see, the outcome — is an
 *   ordinary object again, spread so that an own `__proto__` key stays a key.
 *
 * **The modules.** The kernel's functions are grouped by concern under `kernel/`, each module
 * exporting its functions and one `*_FUNCTIONS` list that {@link PORTABLE_KERNEL_FUNCTIONS}
 * spreads in composition order. This module keeps the entry ({@link runKernel},
 * {@link kernelRunInspect}) and re-exports the rest for the entries that want the whole kernel.
 * A module the browser loads on first paint imports a helper from the `kernel/` module that
 * defines it, never through here: this module reaches the `test` op and the form-test judge, and
 * an eager importer would put them in the first load. The modules import each other and the
 * shared engine modules, and take only types from
 * this one: the `test` op (`kernel/form-test-op.ts`), which runs {@link runKernel}, gets it as an
 * argument, so no module and this one import each other. `engine/tests/validation/portable-kernel-modules.test.ts`
 * holds each module to these rules.
 *
 * **Formulas, the clock and run scopes.** The definition a context carries
 * may write its rules as formulas; {@link runKernel} compiles it into a copy with every formula
 * a tree (`kernelCompileDefinition`, `core/expressions/compile.ts`, whose parser and readers are
 * spliced in through `FORMULA_FUNCTIONS` and `COMPILE_FUNCTIONS`) and reads the copy. The
 * context's objects are never changed: a server hands the kernel the definition it stores and
 * hashes. Every rule reader here reads a compiled rule through `kernelCompiledRule` and skips
 * what this side does not apply through `kernelRuleSkipped` (`core/state/submittable-fold.ts`):
 * a rule reading `host.`, one scoped to the browser, one reading the clock when the context
 * gave no `today`. The day, the plugins' formula functions and the parser's signatures reach
 * every rule context through a {@link KernelEvaluation}.
 *
 * The kernel deliberately re-implements the engine logic it must not import: the data-scope
 * value-path derivation, data keys included (`core/tree/data-scope.ts`), the
 * field-constraint semantics
 * (`validation/core/field-constraints.ts`), the file-field readings behind them
 * (`core/schema/file-upload.ts`), and the rules-driven semantic state the browser's
 * `RulesSemanticStateResolver` resolves (`runtime/browser/runtime-orchestrator.ts`).
 * `engine/tests/validation/portable-kernel.test.ts` and `engine/tests/validation/journey-kernel.test.ts` hold the
 * readings identical.
 */

/** One error in the ABI error contract: code + parameters + field mapping. Never prose. */
export type KernelValidationError = ValidationResult["errors"][number];

/**
 * What the kernel does with submitted keys the schema does not define — a per-run choice
 * carried in the serialized context (`WasmSubmissionContext.unknownFields`), so any host
 * can set it at submission time:
 * - `"strip"` (default): silently dropped; the returned `values` are schema-bounded.
 * - `"keep"`: passed through untouched; the caller accepts unknown keys in the submission.
 * - `"reject"`: each unknown key blocks the run with an `unknown_field` contract error
 *   (`parameters.field` names the key; no `componentId`/`path` — there is no component).
 */
export type KernelUnknownFieldsMode = "strip" | "keep" | "reject";

/**
 * What the kernel does with an answer sent for a locked component (disabled or read-only, with
 * a default the server can work out) that is not the answer the form holds there
 * (`kernelLockedAnswers`) — a per-run choice carried in the serialized context
 * (`WasmSubmissionContext.lockedAnswers`):
 * - `"refuse"` (default): each such answer blocks the run with a `field.locked` error on its
 *   component, or `field.lockedByServer` when the lock may be the server's alone (a rule the
 *   browser does not apply as the server does, `kernelLockDecidedByServer`).
 * - `"reset"`: each is replaced by the form's answer (dropped when the default comes to none)
 *   before the answers are folded and judged, and the run says so in its log.
 */
export type KernelLockedAnswersMode = "refuse" | "reset";

/** What a kernel validator is handed: the context, the schema, and the run log to write to. */
export type KernelValidatorContext = ValidationContext & { form?: ComponentNode; log: ValidationLog };

/** A deterministic validator run by the kernel: plain function, context in, errors out. */
export type KernelValidator = (context: KernelValidatorContext) => ValidationResult;

/** The run log as the kernel keeps it: the entries so far, and how many the cap dropped. */
export interface KernelLog extends ValidationLog {
  entries: ValidationLogEntry[];
  dropped: number;
  write(level: ValidationLogLevel, message: string, data?: unknown): void;
}

/** What the kernel hands back across the ABI: the error contract, plus the sanitized values
 * when nothing blocked, plus the run log when it kept anything. `values` is what the form
 * submitted **minus any key the schema does not define, minus the answers of hidden
 * components whose value behaviour excludes them** (a cleared one comes back `undefined`,
 * which serialization drops), **with each calculation it could reproduce as it worked it
 * out**, every answer as JSON carries it (a `NaN` as `null`) — the caller must treat it as
 * the submission, not the raw input. */
export interface KernelOutcome {
  errors: KernelValidationError[];
  /**
   * The delivered keys the form defines that the judged values leave out (hidden answers the
   * fold withheld), in the delivered order. Present, possibly empty, when the context set
   * `reportFold` and the fold ran; absent without the flag and from a refused definition.
   */
  withheld?: string[];
  /**
   * The components whose errors {@link kernelErrorPassesFold} can drop (not validated, or
   * requiredness not applying), by id; a component not listed passes every error. Present only when there is one and the fold ran.
   */
  effectiveState?: Record<string, EffectiveNodeState>;
  /**
   * The fold's per-entry states of the nodes inside a section it read per entry (`fold.rows`):
   * an error at an entry's key is judged by these ({@link kernelErrorPassesFold}). Present only
   * when there is one and the fold ran.
   */
  effectiveRowState?: Record<string, Record<string, EffectiveNodeState>>;
  /** The judged values of a run that blocked, which carries no `values`. */
  submittable?: Record<string, unknown>;
  /** The journey's path, when the context carried a journey. */
  trace?: NonNullable<KernelFoldResult["trace"]>;
  values?: Record<string, unknown>;
  logs?: ValidationLogEntry[];
  /**
   * The value paths whose answers were worked out in the browser and are kept as sent:
   * held to the form's rules like any answer, but not reproduced here.
   * In document order; see {@link kernelClientDerived}. Present only when there is one, and
   * whether or not the run blocked — it describes the answers judged, which a host may keep
   * either way.
   */
  clientDerived?: string[];
  /**
   * The form components in scope for the journey page the context named (`context.page`), in
   * document order — what a host scopes a page's check by without working placement
   * out itself ({@link kernelPageComponentIds}). Present whenever the context names a page and
   * carries a usable journey, empty for a page that places nothing.
   */
  pageComponentIds?: string[];
  /**
   * The components whose server-side rules or calculation read the clock (`today()`, `age()`),
   * in document order: what the verdict turned on the day for, or was left
   * unevaluated for lack of one. Present only when there is one, blocked or not.
   */
  clockDependent?: string[];
  /**
   * The components whose `server` or `server-secret` rules this run applied, in document
   * order: rules the browser never ran. Present only when there is one, blocked or not.
   */
  serverRules?: string[];
  /**
   * The components whose own `visibleWhen` this run could not replay, in document order: it
   * reads `host.`, is scoped to the browser, or reads the clock when the context gave no day. Such a component, and everything under it, is treated as hidden for
   * requiredness ({@link kernelFoldRelaxUnreplayable}): the server never demands an answer the
   * browser may have hidden. Present only when there is one, blocked or not.
   */
  visibilitySkipped?: string[];
  /**
   * The flat value index of `values`: one row per answer, built from the same
   * sanitized object, so an answer stripped or withheld is not indexed
   * ({@link kernelValueIndex}). Present whenever `values` is.
   */
  index?: KernelIndexRow[];
  /**
   * The context's `document` as canonical text, every key sorted by code unit: the
   * document as sent, not the values the run returns. Present only when the context carried
   * one, blocked or not ({@link kernelDocumentDigest}).
   */
  canonical?: string;
  /** SHA-256, lowercase hex, of the UTF-8 bytes of `canonical`. Present exactly when `canonical` is. */
  digest?: string;
}

/**
 * One row of a run's value index: `path` is the submitted key with its entry
 * indexes taken out, `delta` those indexes joined with `.` (and, for an item of a list of
 * scalars, its position), `value` the answer as the values hold it.
 */
export interface KernelIndexRow {
  path: string;
  delta: string;
  value: unknown;
}

/**
 * What one run evaluates rules with beyond the answers: the host's calendar day
 * (`today()`, `age()`; absent, a clock-reading rule is skipped as a `host.` read is) and the
 * plugins' formula functions, on every rule context the kernel builds.
 */
export interface KernelEvaluation {
  today?: string;
  /**
   * The values `host.` reads, as the server supplied them (`context.hostContext`): a plain record.
   * Present, every rule reading `host.` is evaluated against it, a key it lacks reading as no
   * answer; absent, such a rule is skipped ({@link kernelRuleSkipped}).
   */
  hostContext?: Record<string, unknown>;
  /** The run's compiled `matches` patterns: one plain object every rule context shares. */
  regexCache?: Record<string, unknown>;
  functions?: Record<string, (args: unknown[]) => unknown>;
  /**
   * The rule being evaluated now, `rules:<componentId>:<key>` (`journey:<id>` for a journey
   * condition), set by the kernel before each evaluation ({@link kernelMarkRule}) so a plugin
   * function that throws can be named with its rule. Written only, never read by
   * a rule.
   */
  where?: string;
  /**
   * The ids of the components whose `rules.value` did not parse, so the compiled tree has no
   * rule for them. Their sent value is kept and taken on trust: listed in
   * `unreproduced`, hence in `clientDerived`.
   */
  unparsedCalculations?: string[];
  /**
   * Where a formula function says what it did not do (a size cap tripped, a plugin's result
   * dropped): the run's log, one line per message. Set by the run, passed on to every rule
   * context as `warn`.
   */
  warn?: (message: string) => void;
  /**
   * The run's row cap (`context.rowsCap`, the host's): handed to the fold, which reads a data
   * grid's entries for their cells' `validWhen` up to it. Absent, the default.
   */
  rowsCap?: number;
}

/**
 * The kernel entry point: partition unknown fields per `context.unknownFields` -> fold ->
 * schema constraints -> plugin validators -> outcome. `context.form` is the schema root.
 *
 * The fold ({@link kernelFoldSubmission}) resolves every component's rules over
 * the submittable view, as the browser runtime does, and with `context.journey` works out the
 * path from the values and folds everything off it to hidden. Before it, the calculations are
 * worked out again from what was sent, so a forged calculated answer steers nothing. Its states
 * decide what is checked: a hidden component is validated and required only as its
 * hidden-behaviour policy says — though an answer it still submits keeps its format checks —
 * a path that ends at an exit page is refused (`journey.exit`), and a fold that does not settle
 * is refused (`fold.unsettled`). Its `required` record decides which empty answers
 * are refused: a component's `required` flag OR its `requiredWhen` holding over the settled
 * view, a rule reading `host.` never counting here. Its submittable values are what validators
 * see and what comes back as `values`, only when no blocking error was found. This applies
 * to every form, not only journeys: a field hidden by its own rule (or by a
 * hidden ancestor) stops being required here, as in the browser, a field
 * whose `requiredWhen` holds is required here as in the browser, and a hidden answer its value
 * behaviour excludes is dropped.
 *
 * Validator-authored errors pass through untouched — the kernel adds, it does not rewrite —
 * except that one on a component the fold does not validate is dropped, as the browser drops
 * it (`errorPassesHiddenPolicy`). Each step writes to the run log (`context.logLevel` sets
 * what is kept), and so may the validators through `context.log`; what was kept
 * comes back as `logs`.
 *
 * **Presentations.** A journey's page may hold nodes the presentation owns.
 * The kernel places through them — a form field a page references, fills or works out counts
 * as asked on that page (`journeyOwnership`) — and otherwise knows nothing of them: it reads
 * none of their rules and no worked-out value's expression, and their answers are not form
 * values. A key an own field's answer would travel under (`@<presentation>.<id>`) is a key the
 * schema does not define, like any other: `unknownFields` decides it, and honest browsers
 * never send one. Two things come back beside the verdict. `clientDerived` lists the value
 * paths of the judged answers that were worked out in the browser and kept as sent
 * ({@link kernelClientDerived}); each is still held to the form's rules. With `context.page`
 * naming a page of the journey, `pageComponentIds` lists the form components in scope for it
 * ({@link kernelPageComponentIds}), so a host can keep a page's check to that page; the
 * verdict itself is the whole submission's either way.
 *
 * **Formulas.** Before anything reads a rule, the definition and the
 * journey are compiled into copies with every formula a tree (`kernelCompileDefinition`);
 * the context's own objects are never changed, since a server hands over the definition it
 * stores and hashes. `signatures` is what the parser checks a call against: the built-in
 * table's plus the wired plugins' (the kernel cannot read the table itself: it is data the
 * sandbox program is not spliced with); a caller that passes none parses against the built-ins
 * alone (`kernelBuiltInFunctionSignatures`), so a plugin's function is reported.
 * `context.formulaErrors`, else the form's own `root.configuration.formulaErrors`, else `fail`, says what a problem
 * costs: one `formula.invalid` error each and no judging at all (no fold, no constraints, no
 * validators), or, under the explicit opt-in `warn`, a log line each (`kernelFormulaPolicy`).
 * A clean compile logs nothing, so a run
 * over a form without formulas says what it always said. `context.today` is the day the
 * rules read (`today()`, `age()`), checked to be a real calendar date (else warned about and
 * treated as absent); `functions` are the plugins' formula functions, on every rule context.
 * Two more optional outcome keys, each only when non-empty: `clockDependent` and `serverRules`.
 * The journey's shape is checked after the compile, on the compiled copy, as the browser
 * checks its own: a page or route `when` of a shape no reader accepts is a formula problem
 * under the policy on both sides, and `journey.invalid` names only a shape the compile leaves
 * as it found it ({@link kernelIsJourney}).
 *
 * **The document and the index.** `context.document` is the delivered document as
 * the host received it (an envelope, or a signed wrapper), not rewritten: the outcome then
 * carries its canonical text and SHA-256 digest ({@link kernelDocumentDigest}), whatever the
 * verdict, so a host stores both and never serializes a document itself. Both are worked out
 * first, before the compile, the fold and the validators, and validators never see the
 * document (it is left out of their context), so nothing the run does can change what they
 * name. The verdict never reads it; the answers judged are `context.values`. A validator that
 * throws blocks the run with `validator.failed` (`parameters.validator`, its 1-based position;
 * the message goes to the log at `error`) instead of ending it, so the outcome still comes back. Whenever `values` comes back, `index`
 * comes with it: the same object as one row per answer ({@link kernelValueIndex}).
 *
 * **Choice answers.** Once the fold has settled the values that will be stored, every
 * choice answer among them is held to its options (`kernelCheckOptions`,
 * `portable-options.ts`): the options the host drew for a component (`context.choiceOptions`, by
 * component id) when it gave them, else inline options from the definition, a data source's from
 * `context.optionSnapshot`, a source absent from the snapshot refused (`option.sourceUnavailable`), the answer's shape
 * always. A select, radio or checkbox group the definition gives no options and no source, and the
 * host gave none for, takes any answer of its shape. A refusal is an `option.notAllowed` error and
 * stands on a hidden component too.
 *
 * **Rows.** A collection, a data grid or a repeating section, holding more rows than
 * `context.rowsCap` (the host's; 500 when absent) is refused with `rows.max` at its collection
 * path (`parameters` `{ max, count }`); a grid's own `maxRows` applies below the cap. A
 * `rowsCap` that is not a positive safe integer refuses the run with `rowsCap.invalid` (stage
 * `validation`), and the log says so at `error`.
 */
export function runKernel(
  context: ValidationContext & {
    form?: ComponentNode;
    unknownFields?: KernelUnknownFieldsMode;
    lockedAnswers?: KernelLockedAnswersMode;
    logLevel?: ValidationLogThreshold;
    journey?: Journey;
    page?: string;
    today?: string;
    /** The values `host.` reads, supplied by the server (never the browser's); see {@link KernelEvaluation.hostContext}. */
    hostContext?: unknown;
    formulaErrors?: FormulaErrorPolicy;
    riskyPatterns?: string;
    /**
     * The host's cap on the rows a collection may hold, a data grid and a repeating section
     * alike: a positive safe integer. Absent (or `null`), 500. Anything else refuses the run
     * (`rowsCap.invalid`). Never read from the definition: a form author cannot raise it.
     */
    rowsCap?: number | null | undefined;
    reportFold?: boolean;
    document?: unknown;
    optionSnapshot?: KernelOptionSnapshot;
    /**
     * The options the host drew for its choices, by component id (`KernelChoiceOptions`): each
     * named component's answer is held to them. Read tolerantly: anything but a record gives none.
     */
    choiceOptions?: unknown;
    /** The definition's `translations`: read tolerantly, only to word messages. */
    translations?: unknown;
    /**
     * The host's translation catalog (shape: locale, kind, owner, property, string
     * leaves): read tolerantly, before the map under the same tag.
     * Absent when the host has none.
     */
    catalog?: unknown;
    /**
     * The definition's `kinds` map (type -> engine base type, `core/schema/component-kinds.ts`):
     * the field constraints and the option check read a type it names as its base. Read
     * tolerantly: anything that is not a record of strings naming engine types maps nothing.
     */
    kinds?: unknown;
  },
  validators: readonly KernelValidator[],
  functions?: Record<string, (args: unknown[]) => unknown> | null,
  signatures?: FormulaFunctionSignature[],
  cache?: KernelPreparedCache
): KernelOutcome {
  // Before anything walks the definition: components nested past the limit (root = level 1) are
  // refused with a typed error, not walked (the sandbox's own stack is what a deep tree would
  // exhaust). The run then judges as a run with no schema.
  // A data grid with no binding is bound at its id, as the browser compiles it
  // (`normalizeDataGrids`), before anything — the depth check included — walks the tree:
  // every reader below knows a grid only by its `collection`. The context's own objects are
  // never changed.
  const givenForm = context.form as ComponentNode | null | undefined;
  const form = givenForm !== undefined && givenForm !== null ? kernelNormalizeDataGrids(givenForm) : givenForm;
  const tooDeepAt = form !== undefined && form !== null ? kernelComponentTooDeep(form, context.journey) : undefined;
  // Then what no walk survives: a node that is no record, a slot that is no list, ids whose
  // parents loop. `check` refuses each; a run not given that verdict refuses here, typed, rather
  // than throw a raw TypeError or walk an ancestor chain that never ends.
  const faultAt =
    tooDeepAt === undefined && form !== undefined && form !== null ? kernelComponentTreeFault(form) : undefined;
  const authored = tooDeepAt === undefined && faultAt === undefined ? form : undefined;
  const givenValues = context.values as Record<string, unknown> | null | undefined;
  const rawValues = givenValues ?? {};
  const mode: KernelUnknownFieldsMode =
    context.unknownFields === "keep" || context.unknownFields === "reject" ? context.unknownFields : "strip";
  const errors: KernelValidationError[] = [];
  const log = kernelCreateLog(context.logLevel);
  if (tooDeepAt !== undefined) {
    errors.push({
      code: "definition.tooDeep",
      stage: "definition",
      source: "wasm",
      parameters: { where: tooDeepAt, limit: kernelMaxComponentDepth() }
    });
    log.error(
      "the definition is refused: components nest more than " +
        kernelMaxComponentDepth() +
        " levels deep (at " +
        tooDeepAt +
        ")"
    );
  }
  if (faultAt !== undefined) {
    errors.push({ code: faultAt.code, stage: "definition", source: "wasm", parameters: { where: faultAt.where } });
    log.error(
      "the definition is refused: " +
        (faultAt.code === "definition.idCycle"
          ? "a component shares an id with one of its own ancestors"
          : "a component or a children slot is not of the shape a form tree has") +
        " (at " +
        faultAt.where +
        ")"
    );
  }
  // The document as the host received it, named before anything else runs: no compile, fold or
  // validator can change the text the digest is over, and a validator that throws cannot lose it.
  const named = context.document !== undefined ? kernelDocumentDigest(context.document) : undefined;
  function brief(error: KernelValidationError): Record<string, unknown> {
    return error.componentId !== undefined
      ? { code: error.code, componentId: error.componentId }
      : { code: error.code };
  }
  // The locale picks a message text: a text of at most 35 characters (a BCP 47 tag fits), else
  // read as absent, so a host passing a request member through never gets a raw TypeError.
  let locale = "en";
  const givenLocale: unknown = context.locale;
  if (givenLocale !== undefined && givenLocale !== null) {
    if (typeof givenLocale === "string" && givenLocale.length <= 35) {
      locale = givenLocale;
    } else {
      log.warn("context.locale is not a text of at most 35 characters; treated as absent");
    }
  }
  log.debug("run: " + (authored ? "schema " + authored.id : "no schema") + ", unknown fields " + mode, {
    formId: context.formId,
    locale,
    fields: Object.keys(rawValues).length
  });

  // The day the rules read: a real calendar date, or none.
  let today: string | undefined;
  const givenToday: unknown = context.today;
  if (givenToday !== undefined && givenToday !== null) {
    if (kernelIsDateAnswer(givenToday)) {
      today = givenToday as string;
    } else {
      log.warn("context.today is not a YYYY-MM-DD calendar date; treated as absent", { today: givenToday });
    }
  }
  // The host's cap on a collection's rows: a positive safe integer, or none (the default). Any
  // other value is refused, not read as the default: a host that meant a lower cap and wrote it
  // wrongly (`"100"`, `0`) would otherwise be held to a higher one without a word. The run goes
  // on under the default, so what else it finds is reported beside the refusal.
  if (context.rowsCap !== undefined && context.rowsCap !== null && kernelRowsCap(context.rowsCap) !== context.rowsCap) {
    errors.push({ code: "rowsCap.invalid", stage: "validation", source: "wasm" });
    log.error("context.rowsCap is not a positive safe integer; the submission is refused");
  }
  // `refuseRisky` makes `matches` refuse a pattern of a catastrophic shape built at run time, as
  // the compile refuses a literal one, unless the host allows risky patterns.
  const evaluation: KernelEvaluation = { regexCache: context.riskyPatterns === "allow" ? {} : { refuseRisky: true } };
  if (today !== undefined) {
    evaluation.today = today;
  }
  // The host's row cap, where it is one: the fold checks a grid's rows up to it, as the constraints count them.
  if (typeof context.rowsCap === "number" && kernelRowsCap(context.rowsCap) === context.rowsCap) {
    evaluation.rowsCap = context.rowsCap;
  }
  // The values `host.` reads: a record the server supplied, read as it is (a key it lacks is no
  // answer). Anything else is warned about and read as absent, so the run judges as one given
  // none: every rule reading `host.` skipped, the lenient reading.
  if (context.hostContext !== undefined && context.hostContext !== null) {
    if (typeof context.hostContext === "object" && !Array.isArray(context.hostContext)) {
      evaluation.hostContext = context.hostContext as Record<string, unknown>;
    } else {
      log.warn("context.hostContext is not an object; treated as absent");
    }
  }
  // The options the host drew for its choices, by component id: a record, read by the option
  // check. Anything else is warned about and read as absent (the choices the definition gives no
  // options then take any answer of their shape, as with none given).
  let choiceOptions: unknown = undefined;
  if (context.choiceOptions !== undefined && context.choiceOptions !== null) {
    if (typeof context.choiceOptions === "object" && !Array.isArray(context.choiceOptions)) {
      choiceOptions = context.choiceOptions;
    } else {
      log.warn("context.choiceOptions is not an object; treated as absent");
    }
  }
  // A plugin function that throws answers `undefined` in the evaluator. The run
  // records each throw against the rule being evaluated (`evaluation.where`) so a
  // `fail` policy can refuse the submission naming the rule, and a `warn` one can say so; the
  // wrapper rethrows, so what the rule reads is unchanged.
  const thrown: Array<{ where: string; name: string; message: string }> = [];
  const thrownSeen = kernelRecord() as Record<string, true>;
  // What a formula function says it did not do (a size cap, a plugin result that is not data)
  // goes to the run's log once per message, and to no other record: the rule reads no answer.
  const warnedFormula = kernelRecord() as Record<string, true>;
  // Whether `where` (`rules:<id>:<key>`) is a rule the compile honours as `server-secret`: what
  // a run says of it carries no rule text, as `check` does.
  const secretWhere = kernelRecord() as Record<string, boolean>;
  function isSecretWhere(where: string): boolean {
    if (authored === undefined || authored === null || where.indexOf("rules:") !== 0) {
      return false;
    }
    if (secretWhere[where] === undefined) {
      const probe = kernelRedactSecretProblems([{ where, code: "invalidRule", message: "" }], authored)[0];
      secretWhere[where] = probe !== undefined && probe.message !== "";
    }
    return secretWhere[where] === true;
  }
  evaluation.warn = function (message: string): void {
    if (evaluation.where !== undefined && isSecretWhere(evaluation.where)) {
      message = "a function in a server-secret rule did not answer; the details are withheld";
    }
    if (kernelOwn(warnedFormula, message) !== true) {
      warnedFormula[message] = true;
      log.warn("formula function: " + message);
    }
  };
  if (functions !== undefined && functions !== null && typeof functions === "object") {
    const wrapped = kernelRecord() as Record<string, (args: unknown[]) => unknown>;
    for (const name of Object.keys(functions)) {
      const original = functions[name] as (args: unknown[]) => unknown;
      wrapped[name] =
        typeof original !== "function"
          ? original
          : function (args: unknown[]): unknown {
              try {
                const result = original(args);
                // A result that is not plain data (NaN, a promise, a function, a Date, a class
                // instance) is no answer: said once, named, and read as `undefined`.
                const problem = kernelExprPluginProblem(result);
                if (problem !== undefined) {
                  (evaluation.warn as (message: string) => void)(
                    'the function "' + name + '" returned ' + problem + "; read as no answer"
                  );
                  return undefined;
                }
                return result;
              } catch (failure) {
                const where = evaluation.where !== undefined ? evaluation.where : "";
                if (kernelOwn(thrownSeen, where + "\n" + name) !== true) {
                  thrownSeen[where + "\n" + name] = true;
                  thrown.push({ where, name, message: failure instanceof Error ? failure.message : String(failure) });
                }
                throw failure;
              }
            };
    }
    evaluation.functions = wrapped;
  }

  // The compile point: copies with every formula a tree, the context's objects untouched. A
  // problem is judged by the context's policy, else the form's own, else `fail`. The journey
  // is compiled before its shape is checked (`kernelIsJourney`, below), exactly as the browser
  // reads its journeys from the compiled copy: a page or route `when` that is not a formula, a
  // tree or the object form is the compile's problem (reported, and the condition dropped), so
  // both sides judge such a journey alike under the policy. `journey.invalid` is kept for what
  // the compile cannot repair: a journey that is not an object, has no id or pages, a page
  // whose components or routes are not lists, an unknown kind or end check.
  let root = authored;
  let journeySource: unknown = context.journey;
  let prepared: KernelPrepared | undefined;
  let sharesDefinition = false;
  // The keys' shapes and whether the schema defines them, asked once per key over the whole run.
  const keyMemo: KernelKeyMemo = {
    defined: kernelRecord() as Record<string, boolean>,
    shapes: kernelRecord() as Record<string, string | false>
  };
  let refused = false;
  // The run's policy for definition problems: the context's, else the form's own,
  // else `fail`. Read once; the compile's problems and the field constraints' uncompilable
  // pattern are judged by the same word.
  const formulaPolicy: FormulaErrorPolicy = kernelFormulaPolicy(
    authored ? authored.configuration : undefined,
    context.formulaErrors
  );
  if (authored) {
    // The prepared definition: the compile and what a run builds over its tree, worked
    // out once per definition when the host keeps a cache (the same definition, policy word,
    // risky-pattern word and signatures are the same object), else for this run alone. Either
    // way the run reads the same data, so a hit cannot change an outcome; what the compile
    // found is judged and logged below on every run.
    // A caller that hands no signatures (a direct call: every host passes its own list) parses
    // against the built-ins, as a host with no plugins does.
    const parserSignatures = Array.isArray(signatures) ? signatures : kernelBuiltInFunctionSignatures();
    const cacheKey =
      cache !== undefined
        ? kernelPreparedKey(
            cache,
            authored,
            context.journey,
            undefined,
            formulaPolicy,
            context.riskyPatterns,
            parserSignatures
          )
        : undefined;
    let remembered = cache !== undefined && cacheKey !== undefined ? kernelPreparedLookup(cache, cacheKey) : undefined;
    if (remembered === undefined) {
      remembered = kernelPrepareDefinition(
        authored,
        context.journey,
        undefined,
        context.riskyPatterns,
        parserSignatures
      );
      if (cache !== undefined && cacheKey !== undefined) {
        kernelPreparedStore(cache, cacheKey, remembered);
        // Shares nodes with the definition this run was handed, until a validator could see it.
        sharesDefinition = true;
      }
    }
    prepared = remembered;
    const compiled = remembered;
    root = compiled.root;
    // Findings that never refuse a run (a condition that is no yes-or-no): one warn line each,
    // whatever the policy, as the browser's console line says.
    // A problem on a server-secret rule says where and what kind, never the rule's text.
    for (const warning of compiled.warnings.length > 0
      ? kernelRedactSecretProblems(compiled.warnings, authored)
      : compiled.warnings) {
      log.warn("formula warning: " + warning.where + ": " + warning.message);
    }
    if (compiled.unparsedCalculations.length > 0) {
      evaluation.unparsedCalculations = compiled.unparsedCalculations;
    }
    journeySource = compiled.journey;
    if (compiled.problems.length > 0) {
      const policy = formulaPolicy;
      // A rule the server runs that calls a function the server does not have is not a rule it
      // may drop: the browser, which has the function, enforces it, and a server that read the
      // rule as absent would accept what the browser refuses. Under
      // `fail` every problem refuses; under `warn` an `unknownFunction` problem on a rule that
      // runs on the server refuses too, naming the function. A browser-only rule keeps the
      // policy.
      let authoredIndex: ReturnType<typeof kernelTreeIndex> | undefined;
      let refusals = 0;
      const reported = kernelRedactSecretProblems(compiled.problems, authored);
      for (let at = 0; at < compiled.problems.length; at += 1) {
        const problem = compiled.problems[at] as FormulaProblem;
        const said = reported[at] as FormulaProblem;
        let refuses = policy === "fail";
        if (!refuses && policy === "warn" && problem.code === "unknownFunction") {
          if (authoredIndex === undefined) {
            authoredIndex = kernelTreeIndex(authored);
          }
          refuses = kernelProblemRunsOnServer(authoredIndex, problem.where);
        }
        if (refuses) {
          refusals += 1;
          const parameters: Record<string, unknown> = { where: problem.where, message: said.message };
          if (
            said === problem &&
            problem.code === "unknownFunction" &&
            problem.params !== undefined &&
            problem.params.name !== undefined
          ) {
            parameters.function = problem.params.name;
          }
          errors.push({ code: "formula.invalid", stage: "definition", source: "wasm", parameters });
          log.error("formula invalid: " + problem.where + ": " + said.message);
        } else if (policy === "warn") {
          log.warn("formula invalid: " + problem.where + ": " + said.message);
        }
      }
      if (refusals > 0) {
        refused = true;
        log.error("the definition is refused: " + refusals + " formula problem(s); nothing else is judged");
      }
    }
    // A calculation or a default that reads a data key no component owns is a structure problem,
    // under every formula policy, as the browser refuses to open such a form: its calculations
    // read every key the answers hold, a host's extra among them, while this side reads only the
    // keys the schema defines, so the two would work the answer out differently. Named by the
    // rule; the key it reads is not, as a server-secret rule's text is not.
    if (!refused) {
      const compiledRoot = root;
      const unowned = kernelPreparedGet(prepared, compiledRoot, "unownedReads", function () {
        return kernelUnownedRuleReads(compiledRoot);
      });
      for (const read of unowned) {
        errors.push({
          code: "rule.readsUnownedKey",
          componentId: read.componentId,
          stage: "definition",
          source: "wasm",
          parameters: { where: "rules:" + read.componentId + ":" + read.key }
        });
      }
      if (unowned.length > 0) {
        refused = true;
        log.error(
          "the definition is refused: " +
            unowned.length +
            " calculation(s) or default(s) read a key no component owns; nothing else is judged"
        );
      }
    }
  }

  let values: Record<string, unknown>;
  // The delivered keys the form defines (what a withheld answer is told apart from): the
  // partition's known keys, or every delivered key when unknown fields are kept.
  let definedValues: Record<string, unknown> = rawValues;
  // Rows posted as `{}`.
  let emptyRows: string[] = [];
  if (!root) {
    values = { ...rawValues };
  } else if (mode === "keep") {
    // Rows posted whole are still read as flat keys, so every reader sees one shape;
    // anything else, a malformed list included, is kept as sent.
    const rows = kernelFlattenRows(rawValues, root, prepared, keyMemo.shapes);
    values = { ...rows.values };
    emptyRows = rows.emptyRows;
    if (rows.superseded.length > 0) {
      log.info("rows posted whole dropped: their entries were sent as keys", { fields: rows.superseded });
    }
    if (rows.unreadable.length > 0) {
      log.info("objects too deep to read as keys, and values at a container key, not stored", {
        fields: rows.unreadable
      });
    }
  } else {
    const partition = kernelPartitionValues(rawValues, root, prepared, keyMemo);
    values = partition.known;
    definedValues = partition.known;
    emptyRows = partition.emptyRows;
    if (partition.superseded.length > 0) {
      log.info("rows posted whole dropped: their entries were sent as keys", { fields: partition.superseded });
    }
    if (partition.unknownKeys.length > 0) {
      log.info(mode === "reject" ? "unknown fields rejected" : "unknown fields stripped", {
        fields: partition.unknownKeys
      });
    } else {
      log.debug("no unknown fields");
    }
    if (mode === "reject") {
      for (const key of partition.unknownKeys) {
        // No componentId/path: an unknown field has no component for the renderer to mark;
        // the key travels in parameters so hosts can report it.
        errors.push({
          code: "unknown_field",
          stage: "sanitization",
          source: "wasm",
          parameters: { field: key }
        });
      }
    }
  }

  let effective: Record<string, EffectiveNodeState> | undefined;
  /** Each entry's states of the nodes the fold read per entry (`fold.rows`). */
  let effectiveRows: Record<string, Record<string, EffectiveNodeState>> | undefined;
  // Calculations that do not settle: no one stored value to judge, refused below.
  let unsettledCalculations: string[] | undefined;
  let clientDerived: string[] = [];
  let clockDependent: string[] = [];
  let serverRules: string[] = [];
  let visibilitySkipped: string[] = [];
  let pageComponentIds: string[] | undefined;
  let foldTrace: KernelFoldResult["trace"];
  if (root && !refused) {
    let journey: Journey | undefined;
    if (journeySource !== undefined && journeySource !== null) {
      // The compiled copy's shape: what the browser's `validateJourneyShape` sees of the same
      // journey once compiled (`readJourneys` reads the compiled definition too).
      // The structure caps hold at run too: a host that takes the journey from
      // anywhere but a gated stored definition cannot hand the walk more than the definition may
      // hold. Read off the raw lists, before the shape check walks them.
      const caps = kernelStructureLimits();
      let tooMany: "journey.page.tooMany" | "journey.route.tooMany" | undefined;
      let cap = 0;
      const rawPages: unknown =
        typeof journeySource === "object" ? (journeySource as { pages?: unknown }).pages : undefined;
      if (Array.isArray(rawPages)) {
        if (rawPages.length > caps.pages) {
          tooMany = "journey.page.tooMany";
          cap = caps.pages;
        } else {
          for (const page of rawPages) {
            const routes: unknown =
              typeof page === "object" && page !== null ? (page as { routes?: unknown }).routes : undefined;
            if (Array.isArray(routes) && routes.length > caps.routesPerPage) {
              tooMany = "journey.route.tooMany";
              cap = caps.routesPerPage;
              break;
            }
          }
        }
      }
      if (tooMany !== undefined) {
        errors.push({ code: tooMany, stage: "journey", source: "wasm", parameters: { limit: cap } });
        log.error("the context's journey is over the structure caps (" + tooMany + ", at most " + cap + ")");
      } else if (kernelIsJourney(journeySource)) {
        journey = journeySource;
      } else {
        // A host bug, not the person's: fail closed rather than judge the answers as a whole
        // form, which would both require fields the person was never shown and submit answers
        // from branches they did not take.
        errors.push({ code: "journey.invalid", stage: "journey", source: "wasm" });
        log.error("the context's journey is not a usable journey (the shape validateJourneyShape checks)");
      }
    }
    // A route condition that reads the clock, with no day to read it by:
    // the path cannot be replayed, so the submission is refused, whether the
    // route leads to a page or past an exit page, rather than guess one the person did not take.
    // The walk still runs, so the errors of the path it fell through to follow the refusal. A
    // host that runs a journey passes `context.today`.
    if (journey !== undefined && today === undefined) {
      const clockPages = kernelJourneyClockPages(journey);
      if (clockPages.length > 0) {
        errors.push({
          code: "journey.clockDependent",
          stage: "journey",
          source: "wasm",
          parameters: { journey: journey.id, page: clockPages[0] as string }
        });
        log.error("the journey reads the clock (page " + clockPages[0] + ") and the context gave no today");
      }
    }
    // The fold logs only what it changed — a journey's path, answers withheld, a fold that
    // would not settle — so a run over a form with neither says what it always said.
    let fold = kernelFoldSubmission(root, values, journey, evaluation, prepared, keyMemo);
    // Answers on locked components that are not the form's: refused, or under `reset` put back
    // to the form's and folded again, so no rule reads the answer that was sent. One that is
    // still not the form's after that (a reset that unlocked or locked another) is refused.
    let locked = kernelLockedAnswers(root, values, fold.effective, evaluation, prepared, fold.rows);
    if (locked.length > 0 && context.lockedAnswers === "reset") {
      const reset: Record<string, unknown> = kernelRecord() as Record<string, unknown>;
      for (const key of Object.keys(values)) {
        reset[key] = values[key];
      }
      for (const entry of locked) {
        if (entry.expected === undefined) {
          delete reset[entry.path];
        } else {
          reset[entry.path] = entry.expected;
        }
      }
      log.info("answers on locked components reset to the form's", {
        fields: locked.map(function (entry: { path: string }): string {
          return entry.path;
        })
      });
      values = reset;
      fold = kernelFoldSubmission(root, values, journey, evaluation, prepared, keyMemo);
      locked = kernelLockedAnswers(root, values, fold.effective, evaluation, prepared, fold.rows);
    }
    // A lock the server alone may have decided (a rule the browser does not apply as the server
    // does) is `field.lockedByServer`: the browser may have left the field editable, so the
    // answer was changed honestly, and the person is told the server locked it.
    for (const entry of locked) {
      errors.push({
        code: entry.server ? "field.lockedByServer" : "field.locked",
        componentId: entry.componentId,
        path: entry.path,
        stage: "field-constraints",
        source: "wasm"
      });
    }
    if (locked.length > 0) {
      log.info("answers on locked components refused", {
        fields: locked.map(function (entry: { path: string }): string {
          return entry.path;
        })
      });
    }
    effective = fold.effective;
    effectiveRows = fold.rows;
    foldTrace = fold.trace;
    clientDerived = fold.clientDerived;
    clockDependent = fold.clockDependent;
    serverRules = fold.serverRules;
    visibilitySkipped = fold.visibilitySkipped;
    if (fold.ownership !== undefined && typeof context.page === "string") {
      pageComponentIds = kernelPageComponentIds(fold.ownership, context.page);
    }
    if (fold.recalculated.length > 0) {
      log.info("calculations recomputed", { fields: fold.recalculated });
    }
    if (!fold.calculationsConverged) {
      // The browser refuses to open such a form; the server refuses the submission, naming
      // the calculations, rather than keep a value that is an artifact of the pass count.
      unsettledCalculations = fold.calculationCycle !== undefined ? fold.calculationCycle : [];
      const named = unsettledCalculations.join(" -> ");
      const message = "the calculations do not settle" + (named !== "" ? ": " + named : "");
      const first = unsettledCalculations[0] !== undefined ? unsettledCalculations[0] : "";
      // A loop the check names through a default (`a` seeded from `a + 1`) names that rule.
      const firstNode =
        first !== ""
          ? kernelOwn(kernelPreparedGet(prepared, root, "tree", () => kernelTreeIndex(root)).nodeById, first)
          : undefined;
      const seededOnly =
        firstNode !== undefined && !!firstNode.rules && !firstNode.rules.value && !!firstNode.rules.defaultValue;
      errors.push({
        code: "formula.invalid",
        stage: "definition",
        source: "wasm",
        parameters: {
          where: "rules:" + first + ":" + (seededOnly ? "defaultValue" : "value"),
          message
        }
      });
      log.error("formula invalid: " + message);
    }
    if (!fold.converged) {
      // Rules that keep flipping one another through the answers they hide: there is no one
      // submittable view to judge, so refuse, with the form-level error the browser raises for
      // the same fold. A browser's own submission seldom trips this — it sends its
      // last pass's view, which may settle at once here — so this is for a host that sends
      // the answers as stored.
      errors.push({ code: "fold.unsettled", stage: "state", source: "wasm" });
      log.error("fold did not settle after " + fold.passes + " passes; the submission is refused");
    }
    if (journey !== undefined && fold.trace !== undefined) {
      log.debug(
        "journey " + journey.id + ": " + fold.trace.pages.length + " page(s) on the path, ends at " + fold.trace.end,
        {
          pages: fold.trace.pages
        }
      );
      if (fold.trace.end === "exit") {
        const exitPage = fold.trace.pages[fold.trace.pages.length - 1];
        errors.push({
          code: "journey.exit",
          stage: "journey",
          source: "wasm",
          parameters: exitPage !== undefined ? { journey: journey.id, page: exitPage } : { journey: journey.id }
        });
        log.info("journey ended at an exit page", { page: exitPage });
      }
    }
    const withheld: string[] = [];
    for (const key of Object.keys(values)) {
      // An entry holding `undefined` is not an answer: JSON would not have carried it.
      if (values[key] !== undefined && !Object.prototype.hasOwnProperty.call(fold.submittable, key)) {
        withheld.push(key);
      }
    }
    if (withheld.length > 0) {
      log.info("hidden values withheld", { fields: withheld });
      // A withheld answer decides nothing. Where rules run in a loop (a field shown while its own
      // row counts), a hidden answer read on the fold's first pass can pick which of two settled
      // views the loop holds, so the answers are folded again without the withheld ones: all of
      // them (what a browser posts), then each withheld field's alone. A fold that comes to
      // another view is two views of one submission and no one of them to judge: refused as a
      // fold that did not settle. Asked only of a sender that posts hidden answers (a browser's
      // own post holds none), once per field withheld, so by the form's size, not the post's.
      if (fold.converged && fold.calculationsConverged) {
        const groups = kernelRecord() as Record<string, true>;
        const groupOf = function (key: string): string {
          const parts = kernelEntryKeyParts(key);
          return parts !== undefined ? parts.collection + "[]." + parts.rest : key;
        };
        for (const key of withheld) {
          groups[groupOf(key)] = true;
        }
        const held = kernelRecord() as Record<string, true>;
        for (const key of withheld) {
          held[key] = true;
        }
        const names = Object.keys(groups);
        const view =
          kernelStableStringify(fold.submittable) +
          kernelStableStringify(fold.required) +
          kernelStableStringify(fold.invalid);
        // `-1`: every withheld answer left out; then one field's at a time (not again where
        // there is one field alone).
        for (let at = -1; at < (names.length > 1 ? names.length : 0); at += 1) {
          const sent = kernelRecord() as Record<string, unknown>;
          for (const key of Object.keys(values)) {
            if (kernelOwn(held, key) !== true || (at >= 0 && groupOf(key) !== names[at])) {
              sent[key] = values[key];
            }
          }
          const other = kernelFoldSubmission(root, sent, journey, evaluation, prepared, keyMemo);
          if (
            kernelStableStringify(other.submittable) +
              kernelStableStringify(other.required) +
              kernelStableStringify(other.invalid) !==
            view
          ) {
            errors.push({ code: "fold.unsettled", stage: "state", source: "wasm" });
            log.error("a withheld answer changes what the rest folds to; the submission is refused");
            break;
          }
        }
      }
    }
    // A row whose every answer was withheld is still a row the person had: the browser posts it
    // as `{}`, and it is read as one here too, whichever way it was sent, so its required cells
    // and a grid's row count are asked the same of both. Not a row of a section that itself does
    // not submit (hidden and excluded, or cleared): the browser posts no row of it.
    if (withheld.length > 0) {
      let filled: Record<string, true> | undefined;
      const seen = kernelRecord() as Record<string, true>;
      const owners = kernelPreparedGet(prepared, root, "collectionOwners", () =>
        kernelCollectionOwners(kernelPreparedGet(prepared, root, "tree", () => kernelTreeIndex(root)))
      );
      for (const key of withheld) {
        const parts = kernelEntryKeyParts(key);
        if (parts === undefined || kernelOwn(seen, parts.entry) === true) {
          continue;
        }
        seen[parts.entry] = true;
        const owner = kernelOwn(owners, parts.collection);
        const section = owner !== undefined ? kernelOwn(fold.effective, owner) : undefined;
        if (section !== undefined && (!section.submitValue || section.clearValue)) {
          continue;
        }
        if (filled === undefined) {
          filled = kernelRecord() as Record<string, true>;
          for (const kept of Object.keys(fold.submittable)) {
            const row = fold.submittable[kept] !== undefined ? kernelEntryKeyParts(kept) : undefined;
            if (row !== undefined) {
              filled[row.entry] = true;
            }
          }
        }
        if (kernelOwn(filled, parts.entry) !== true) {
          emptyRows.push(parts.entry);
        }
      }
    }
    // An ordinary object again for validators and the outcome (a plugin may call a method on
    // it); spread, not assigned, so an own `__proto__` key is copied as a key.
    values = { ...fold.submittable };
    // Choice answers held to their options, over the values that will be stored: a
    // hidden answer the form retains is checked, a withheld one is not there. Not passed
    // through the fold's error filter: a refused option stands on a hidden component too,
    // since it is stored all the same.
    // The questions depend on the definition's `kinds` map as well as the tree, so a prepared
    // definition keeps them per map (the prepared key is the tree's text alone).
    const kinds = context.kinds;
    const baseOf = function (type: string): string {
      return kernelKindBase(type, kinds);
    };
    const optionErrors = kernelCheckOptions(
      root,
      values,
      context.optionSnapshot,
      log,
      kernelPreparedGet(prepared, root, "optionQuestions" + kernelKindsSlot(kinds), () =>
        kernelOptionQuestions(root, baseOf)
      ),
      baseOf,
      function (componentId: string, key: string): boolean {
        return kernelFoldJudgedAt(effective, fold.rows, key, componentId);
      },
      choiceOptions
    );
    // A loop, not a spread: a call takes at most 65,535 arguments.
    for (const optionError of optionErrors) {
      errors.push(optionError);
    }
    if (optionErrors.length > 0) {
      log.info("choice answers refused", { errors: optionErrors.map(brief) });
    }

    const constraintErrors = kernelRunFieldConstraints(root, values, locale, effective, fold.required, {
      log,
      formulaErrors: formulaPolicy,
      riskyPatterns: context.riskyPatterns,
      prepared,
      invalidBy: fold.invalid,
      rowStates: fold.rows,
      rowRequiredBy: fold.rowRequired,
      rowInvalidBy: fold.rowInvalid,
      emptyRows,
      rowBoundsBy: fold.rowBounds,
      translations: context.translations,
      catalog: context.catalog,
      kinds,
      rowsCap: context.rowsCap
    });
    for (const constraintError of constraintErrors) {
      errors.push(constraintError);
    }
    const notValidated: string[] = [];
    for (const id of Object.keys(effective)) {
      if (id !== root.id && !(effective[id] as EffectiveNodeState).runValidation) {
        notValidated.push(id);
      }
    }
    const constraintData: Record<string, unknown> = {};
    if (constraintErrors.length > 0) {
      constraintData.errors = constraintErrors.map(brief);
    }
    if (notValidated.length > 0) {
      constraintData.notValidated = notValidated;
    }
    if (fold.requiredByRule.length > 0) {
      constraintData.requiredByRule = fold.requiredByRule;
    }
    log.debug(
      "field constraints: " + constraintErrors.length + " error(s)",
      Object.keys(constraintData).length > 0 ? constraintData : undefined
    );
  }

  // A plugin function that threw while a rule was evaluated: under `fail` a rule
  // that cannot run is no rule to drop, so the submission is refused naming it, as one whose
  // formula does not parse is; under `warn` the run says so. The rule read `undefined`
  // meanwhile. The validators are skipped for a refusal.
  let failedRules = false;
  for (const failure of thrown) {
    const secret = isSecretWhere(failure.where);
    const text = secret
      ? "The details of this problem are withheld."
      : 'function "' + failure.name + '" threw' + (failure.message !== "" ? ": " + failure.message : "");
    if (formulaPolicy === "fail") {
      failedRules = true;
      errors.push({
        code: "formula.invalid",
        stage: "definition",
        source: "wasm",
        parameters: secret
          ? { where: failure.where, message: text }
          : { where: failure.where, message: text, function: failure.name }
      });
      log.error("formula invalid: " + failure.where + ": " + text);
    } else {
      log.warn("formula function threw: " + failure.where + ": " + text);
    }
  }

  // A refused definition is judged by nothing else: the validators would read answers no
  // fold has settled.
  // Validators never see the delivered document: they judge `values`, and the document is the
  // host's record, named above. They are handed a deep-frozen copy of the values,
  // so a write to it changes nothing the run stores.
  // Built once, and only when a validator will run: a run without validators, or a refused one,
  // copies and freezes nothing.
  const validatorBound =
    refused || failedRules || tooDeepAt !== undefined || faultAt !== undefined || unsettledCalculations !== undefined
      ? 0
      : validators.length;
  let validatorContext: (KernelValidatorContext & { document?: unknown }) | undefined;
  if (validatorBound > 0) {
    if (sharesDefinition && prepared !== undefined) {
      // The validators are handed `context.form`, which the prepared definition the cache holds
      // shares nodes with: cut it loose before they run, so nothing they do reaches a later run.
      kernelPreparedIsolate(prepared);
    }
    validatorContext = { ...context, values: kernelFrozenCopy(values), log } as KernelValidatorContext & {
      document?: unknown;
    };
    delete validatorContext.document;
  }
  for (let index = 0; index < validatorBound; index += 1) {
    let result: ValidationResult;
    try {
      result = (validators[index] as KernelValidator)(validatorContext as KernelValidatorContext);
    } catch (thrownError) {
      // Fail closed: a validator that cannot answer blocks the submission, and the run still
      // says what it was sent (the digest, the log).
      errors.push({
        code: "validator.failed",
        stage: "validation",
        source: "wasm",
        parameters: { validator: index + 1 }
      });
      log.error(
        "validator " +
          (index + 1) +
          " threw: " +
          (thrownError instanceof Error ? thrownError.message : String(thrownError))
      );
      continue;
    }
    // A validator that answers nothing usable is no pass: the run
    // fails, as one that cannot run does, instead of ignoring the answer it never gave.
    // The answer is copied once and the copy is what is checked and used: a getter on `errors`
    // (or on an entry's `code`) answers once, so the list judged is the list that is kept.
    // A host's validator may answer anything at all: its answer is read as unknown.
    const answered: unknown = result;
    if (
      answered !== null &&
      typeof answered === "object" &&
      typeof (answered as { then?: unknown }).then === "function"
    ) {
      // A promise is read as one whatever it answers on a second look.
      result = { then: function (): void {} } as unknown as ValidationResult;
    } else if (answered !== null && typeof answered === "object") {
      const listed = (answered as { errors?: unknown }).errors;
      // Every level, by index and own key: a list subclass's `map` (`Symbol.species`) or a
      // parameter that holds itself never reaches what the run judges and writes.
      const copied = Array.isArray(listed) ? kernelValidatorErrorsCopy(listed) : listed;
      if (Array.isArray(listed) && copied === undefined) {
        throw new Error(
          "validator " +
            (index + 1) +
            " returned errors nested past 32 levels, holding themselves or past 100,000 members"
        );
      }
      result = { errors: copied } as ValidationResult;
    }
    const fault = kernelValidatorFault(result);
    if (fault !== undefined) {
      throw new Error("validator " + (index + 1) + " " + fault);
    }
    const folded = effective;
    const foldedRows = effectiveRows;
    const kept =
      folded !== undefined
        ? result.errors.filter((error) => kernelErrorPassesFold(error, folded, foldedRows))
        : result.errors;
    // Only `warning` and `info` let a submission through; a severity nobody defined (a typo, a
    // number) is an error.
    for (const error of kept) {
      const severity: unknown = error.severity;
      if (severity !== undefined && severity !== "error" && severity !== "warning" && severity !== "info") {
        errors.push({ ...error, severity: "error" });
      } else {
        errors.push(error);
      }
    }
    const dropped = result.errors.length - kept.length;
    log.debug(
      "validator " +
        (index + 1) +
        ": " +
        kept.length +
        " error(s)" +
        (dropped > 0 ? ", " + dropped + " on hidden components dropped" : ""),
      kept.length > 0 ? { errors: kept.map(brief) } : undefined
    );
  }

  const blocking = errors.some((error) => (error.severity ?? "error") === "error");
  const reported = errors.length;
  if (reported > kernelErrorCap()) {
    // Cut after the verdict: what was cut can have been the only blocking error, and the marker blocks as it did.
    errors.length = kernelErrorCap();
    errors.push({
      code: "errors.truncated",
      stage: "validation",
      source: "wasm",
      ...(blocking ? {} : { severity: "warning" as const }),
      parameters: { reported, shown: kernelErrorCap() }
    });
  }
  log.info(
    blocking
      ? "blocked: " + errors.length + " error(s)"
      : "accepted: " + errors.length + " error(s), " + Object.keys(values).length + " value(s)"
  );
  const logs = kernelFinishLog(log);
  const outcome: KernelOutcome = blocking ? { errors } : { errors, values };
  if (logs.length > 0) {
    outcome.logs = logs;
  }
  if (clientDerived.length > 0) {
    outcome.clientDerived = clientDerived;
  }
  if (pageComponentIds !== undefined) {
    outcome.pageComponentIds = pageComponentIds;
  }
  if (clockDependent.length > 0) {
    outcome.clockDependent = clockDependent;
  }
  if (serverRules.length > 0) {
    outcome.serverRules = serverRules;
  }
  if (visibilitySkipped.length > 0) {
    outcome.visibilitySkipped = visibilitySkipped;
  }
  if (outcome.values !== undefined) {
    outcome.index = kernelValueIndex(outcome.values);
  }
  // What a host would otherwise fold and partition again: present only when the context asks
  // (`reportFold`) and the fold ran. `withheld` is the
  // defined delivered keys the judged values leave out, in the delivered order; `effectiveState`
  // the components the error filter can act on; `submittable` the judged values of a run that
  // blocked (which carries no `values`); `trace` the journey's path.
  if (context.reportFold === true && effective !== undefined) {
    const judged = outcome.values !== undefined ? outcome.values : values;
    outcome.withheld = Object.keys(definedValues).filter(
      (key) =>
        definedValues[key] !== undefined &&
        !(Object.prototype.hasOwnProperty.call(judged, key) && judged[key] !== undefined)
    );
    const state: Record<string, EffectiveNodeState> = {};
    for (const id of Object.keys(effective)) {
      const node = effective[id] as EffectiveNodeState;
      if (!node.runValidation || !node.requiredApplies) {
        state[id] = node;
      }
    }
    if (Object.keys(state).length > 0) {
      outcome.effectiveState = state;
    }
    if (effectiveRows !== undefined && Object.keys(effectiveRows).length > 0) {
      const rowState: Record<string, Record<string, EffectiveNodeState>> = {};
      for (const entry of Object.keys(effectiveRows)) {
        rowState[entry] = { ...(effectiveRows[entry] as Record<string, EffectiveNodeState>) };
      }
      outcome.effectiveRowState = rowState;
    }
    if (outcome.values === undefined) {
      outcome.submittable = { ...values };
    }
    if (foldTrace !== undefined) {
      outcome.trace = foldTrace;
    }
  }
  // The document as the host received it, judged or not: what it stores and signs receipts
  // over, named before the run began.
  if (named !== undefined) {
    outcome.canonical = named.canonical;
    outcome.digest = named.digest;
  }
  return outcome;
}

/**
 * The per-request introspection entry: the sandbox program's `__datum_inspect` and
 * the in-process adapter's `inspect` both call this over the parsed request, with the same
 * parser signatures the run gets (the built-ins' plus the wired plugins') and the built-ins'
 * names so the inventory can tell a plugin function apart. Answers one of
 * `public` / `check` / `inspect` ({@link kernelInspectDefinition}), or an `abi_mismatch` /
 * `invalid_request` error; never throws, so a host always gets JSON back. Pure and
 * deterministic: no clock, no randomness, the definition handed in never changed. The `inspect`
 * answer lists every value path the kernel reads ({@link kernelDefinitionPaths}). It also answers
 * `test` ({@link kernelFormTestOp}),
 * which runs the form's tests over the kernel's own run: `functions` and `validators` are the
 * host's plugins as a run gets them, so a scenario over a plugin's rule is judged as a
 * submission would be. A host that passes neither runs the tests as an unwired program would.
 */
export function kernelRunInspect(
  request: unknown,
  signatures?: FormulaFunctionSignature[],
  builtins?: string[],
  functions?: Record<string, (args: unknown[]) => unknown> | null,
  validators?: readonly KernelValidator[]
): DefinitionInspectResponse {
  try {
    const known = Array.isArray(signatures) ? signatures : kernelBuiltInFunctionSignatures();
    const names = Array.isArray(builtins) ? builtins : undefined;
    const wired =
      functions !== undefined && functions !== null && typeof functions === "object" ? functions : undefined;
    return kernelInspectDefinition(
      request,
      kernelParseFormula,
      known,
      names,
      kernelDefinitionPaths,
      kernelIsJourney,
      kernelNormalizeDataGrids,
      function (asked: Record<string, unknown>, definition: FormDefinition): DefinitionInspectResponse {
        return kernelFormTestOp(
          asked,
          definition,
          known,
          names,
          runKernel,
          wired,
          Array.isArray(validators) ? validators : undefined
        );
      },
      function (root: FormDefinition["root"]): Array<{ componentId: string; key: string }> {
        return kernelUnownedRuleReads(root);
      }
    );
  } catch (error) {
    return {
      ok: false,
      error: {
        code: "invalid_request",
        message: "The request could not be inspected: " + (error instanceof Error ? error.message : String(error))
      }
    };
  }
}

/** {@link kernelRunInspect} under the name the hosts call it by, beside {@link runKernel}. */
export const runInspect = kernelRunInspect;

/**
 * The complete kernel, in composition order, for adapters that evaluate it as source.
 * Every function above and in the modules under `kernel/` must be here (each module's list),
 * and every function they call from the modules the kernel shares with the browser runtime: the sandbox program is exactly these declarations
 * spliced into one scope, and a missing entry is an unresolved reference at eval time.
 * Built by a call marked pure: a bundle that never reads the list (the PDF program, the form
 * and builder bundles) drops it, and with it every function only the sandbox program needs
 * (the `check` pass among them).
 */
export const PORTABLE_KERNEL_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = /* @__PURE__ */ (() => [
  ...KERNEL_SERIALIZATION_FUNCTIONS,
  ...KERNEL_DATA_SCOPE_FUNCTIONS,
  ...KERNEL_RULE_FUNCTIONS,
  ...KERNEL_FOLD_FUNCTIONS,
  ...KERNEL_FIELD_CONSTRAINT_FUNCTIONS,
  ...KERNEL_RUN_RECORD_FUNCTIONS,
  runKernel,
  // The prepared-definition cache: created by the host, kept between runs on the host's side.
  ...KERNEL_PREPARED_FUNCTIONS,
  kernelRunInspect,
  // The `test` op: the kernel driver's server half, then the op.
  ...FORM_TEST_KERNEL_DRIVER_FUNCTIONS,
  ...KERNEL_FORM_TEST_OP_FUNCTIONS,
  // The modules the kernel shares with the browser runtime.
  ...EXPRESSION_EVALUATOR_FUNCTIONS,
  ...CALCULATION_CYCLE_FUNCTIONS,
  // The formula parser, the definition compiler and the introspection entry.
  ...FORMULA_FUNCTIONS,
  ...COMPILE_FUNCTIONS,
  ...INSPECT_FUNCTIONS,
  // The structure of a definition, answered by the `check` op.
  ...STRUCTURE_FUNCTIONS,
  // The formula function library's groups, which the evaluator dispatches to.
  ...TEXT_FUNCTIONS,
  ...NUMBER_FUNCTIONS,
  ...LIST_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...SEMANTIC_STATE_FUNCTIONS,
  computeEffectiveNodeState,
  ...SUBMITTABLE_FOLD_FUNCTIONS,
  ...JOURNEY_PATH_FUNCTIONS,
  ...ANSWER_KIND_FUNCTIONS,
  // The engine's types and the base a definition's `kinds` map gives any other type.
  ...COMPONENT_KIND_FUNCTIONS,
  // Choice answers held to their options.
  ...PORTABLE_OPTIONS_FUNCTIONS,
  // The form-test parser and judge the `test` op walks a scenario with.
  ...FORM_TEST_PARSE_FUNCTIONS,
  ...FORM_TEST_RUN_FUNCTIONS
])();
