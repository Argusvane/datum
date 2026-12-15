/**
 * The `test` op: a form's tests run inside the kernel, scenario by scenario, over the kernel's
 * own run, as the kernel driver walks them (see the section comment below).
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_FORM_TEST_OP_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices.
 *
 * **The kernel's run is an argument.** A scenario's run is {@link runKernel}, which
 * `../portable-kernel.ts` keeps and hands to {@link kernelFormTestOp} as `run`. This module takes
 * only types from there, so the two do not import each other, and either may load first.
 */

import type { FormDefinition, ComponentNode } from "../../../core/schema/types.js";
import type { FormulaFunctionSignature, FormulaProblem } from "../../../core/expressions/formula-types.js";
import type { Journey } from "../../../core/schema/journey.js";
import {
  kernelOwn,
  kernelRecord,
  kernelJsonAnswers,
  kernelSectionEntries
} from "../../../core/state/submittable-fold.js";
import {
  kernelIsPlainRecord,
  kernelRuleExpression,
  kernelFormulaPolicy,
  kernelCompileDefinition
} from "../../../core/expressions/compile.js";
import type {
  FormTestProblem,
  FormTestScenario,
  FormTestGiven,
  FormTestStartError,
  FormTestSkipReason,
  FormTestAction,
  FormTestRefusal,
  FormTestValue,
  FormTestSnapshot,
  FormTestSnapshotError,
  FormTestStepResult,
  FormTestScenarioStatus,
  FormTestScenarioResult,
  FormTestStatement,
  FormTestExpectation,
  FormTestOpReport,
  FormTestOpScenarioReport
} from "../../../core/form-tests/form-test-types.js";
import { kernelParseFormTests } from "../../../core/form-tests/form-test-parse.js";
import { kernelParseFormula } from "../../../core/expressions/formula.js";
import { kernelEvaluateExpression, type RuleEvaluationContext } from "../../../core/rules/evaluator/evaluator.js";
import {
  kernelRulesInventory,
  kernelInspectError,
  type DefinitionInspectResponse
} from "../../../core/expressions/inspect.js";
import type { JourneyTrace } from "../../../core/journey/journey-types.js";
import { journeyReachable } from "../../../core/journey/journey-path.js";
import type { Expression } from "../../../core/expressions/expression.js";
import { kernelFormTestJudge } from "../../../core/form-tests/form-test-run.js";
import { kernelOptionSourceId, type KernelOptionSnapshot } from "../portable-options.js";
import type { WasmValidationError, WasmSubmissionOutcome } from "../wasm-validation-host.js";
import {
  kernelPrepareDefinition,
  kernelCreatePreparedCache,
  type KernelPreparedCache,
  type KernelPrepared
} from "./prepared.js";
import {
  kernelFormTestServerPut,
  kernelFormTestServerIndex,
  kernelFormTestServerAnswers,
  kernelFormTestServerValues,
  kernelFormTestServerReconcile,
  kernelFormTestServerPageErrors,
  kernelFormTestServerKeepShown,
  kernelFormTestServerAnyBlocking,
  kernelFormTestServerFoldValues,
  kernelFormTestServerEvaluation,
  kernelFormTestServerSelectJourney,
  kernelFormTestServerHostValue,
  kernelFormTestServerComponentIdOf,
  kernelFormTestServerPageOrder,
  kernelFormTestServerSeedRows,
  kernelFormTestServerRowLimit,
  kernelFormTestServerNotScalar,
  kernelFormTestServerOffered,
  kernelFormTestServerWrite,
  kernelFormTestServerAnswerFor,
  kernelFormTestServerRowNotScalar,
  kernelFormTestServerRowRefusal,
  kernelFormTestServerRowAnswers,
  kernelFormTestServerAddRow,
  kernelFormTestServerRemoveRow,
  kernelFormTestServerPage,
  kernelFormTestServerNextPage,
  kernelFormTestServerDeferred,
  kernelFormTestServerShownBlocks,
  kernelFormTestServerReturning,
  kernelFormTestServerComplete,
  kernelFormTestServerMove,
  kernelFormTestServerBackPage,
  kernelFormTestServerChange,
  kernelFormTestServerOnReview,
  kernelFormTestServerRevealPage,
  kernelFormTestServerEffective,
  kernelFormTestServerUnreplayable,
  kernelFormTestServerSnapshotError,
  kernelFormTestServerRequired,
  kernelFormTestServerRowCounts,
  kernelFormTestServerMarkTrace,
  kernelFormTestServerCloseReads,
  kernelFormTestServerVerdictReason,
  type FormTestServerIndex,
  type FormTestServerAnswers,
  type FormTestServerNavigation
} from "./form-test-server.js";
import { kernelResolveText, kernelRowKeyParts, type KernelTextAddress } from "./field-constraints.js";
import {
  kernelPartitionValues,
  kernelComponentIdsByPath,
  kernelTreeIndex,
  kernelNormalizeDataGrids,
  kernelRowsCap
} from "./data-scope.js";
import { kernelCollectionOwners } from "./rules.js";
import { kernelStableStringify } from "./serialization.js";
import { kernelFoldSubmission, kernelIsJourney, type KernelSubmissionFold } from "./fold.js";
import type { KernelValidator, runKernel } from "../portable-kernel.js";

/** The kernel's run ({@link runKernel}), as `../portable-kernel.ts` hands it in. */
export type FormTestOpRun = typeof runKernel;

// --- The `test` op ------------------------------------------
//
// A host runs a form's tests through `__datum_inspect` with `op: "test"`: the scenarios are
// walked here, synchronously, over the kernel's own run (`runKernel`) with the kernel driver's
// server half (`form-test-server.ts`), the parser (`kernelParseFormTests`) and the judge (`kernelFormTestJudge`). It is the kernel
// driver's reading (`createFormTestKernelDriver`) step for step, with the host round trip taken
// out: each run's context and outcome cross JSON exactly as they cross the ABI, so a scenario
// comes to the same steps here and through the driver. Two readings the driver takes from
// modules that are not the kernel's are carried here in kernel shape: the validation messages
// (`resolveValidationMessage` over the field's layered `messages`, each worded through the
// definition's `translations` for the scenario's locale, the engine's English table
// with the definition's `texts` translations over it; no host translation catalog, as the
// driver has none) and the PDF layout a snapshot
// reports (`selectPdfLayoutForValues`, the layout's own shape checks read as far as its kind,
// root, template, fields and areas). `engine/tests/form-tests/kernel-test-op.test.ts` holds the
// copies to their originals.

/** One source the op parses: a definition entry (its `id`) or the request's sidecar text (no id). */
export interface FormTestOpSource {
  id?: string;
  text: string;
}

/** What the scenarios of one `test` request share: the definition read once, as each kernel driver reads it. */
export interface FormTestOpShared {
  definition: FormDefinition;
  /** The root with every data grid bound, as the run reads it. */
  authored: ComponentNode;
  /** The root as the wire carries it (keys in code-unit order), for every run's context. */
  wireForm: unknown;
  /** The definition's `translations` as the wire carries them, for every run's context; absent when it has none. */
  wireTranslations: unknown;
  /** The definition's `kinds` map as the wire carries it, for every run's context; absent when it has none. */
  wireKinds: unknown;
  policy: string;
  /** The request's own `formulaErrors` word, handed to every run; absent, the form's own policy. */
  formulaErrors: string | undefined;
  /**
   * The request's own `rowsCap`, handed to every run and held to by every row a scenario adds;
   * absent, the default (`kernelRowsCap`).
   */
  rowsCap: number | undefined;
  signatures: FormulaFunctionSignature[];
  functions: Record<string, (args: unknown[]) => unknown> | undefined;
  /** The plugin functions' names, which a layout's `when` may call beside the built-ins. */
  pluginNames: string[];
  validators: readonly KernelValidator[];
  /** The kernel's run, every scenario's runs are made with. */
  run: FormTestOpRun;
  cache: KernelPreparedCache;
  base: KernelPrepared;
  index: FormTestServerIndex;
  readsClock: boolean;
  locales: string[];
  problems: FormulaProblem[];
  /**
   * The message catalogs by locale ({@link kernelFormTestOpCatalogsFor}), filled as snapshots ask:
   * a form's messages are worded through its `translations` for the locale they are shown in.
   */
  catalogs: Record<
    string,
    { catalogs: Record<string, Record<string, string> | undefined>; root: Record<string, string> | undefined }
  >;
  layouts: Record<string, unknown>[];
}

/** One scenario's walk: the kernel driver's closure as a record. */
export interface FormTestOpState {
  shared: FormTestOpShared;
  prepared: KernelPrepared;
  answers: FormTestServerAnswers;
  navigation: FormTestServerNavigation;
  journey: Journey | undefined;
  wireJourney: unknown;
  foldJourney: Journey | undefined;
  pageOrder: string[];
  today: string | undefined;
  /** What the scenario's `host.` givens make, the runs' `hostContext`; absent when it gives none. */
  hostContext: Record<string, unknown> | undefined;
  /** {@link FormTestOpState.hostContext} as the wire carries it. */
  wireHostContext: unknown;
  locale: string;
  optionSnapshot: KernelOptionSnapshot | undefined;
  wireOptions: unknown;
  shown: WasmValidationError[];
  verdict: "accepted" | "refused" | undefined;
  submitted: Record<string, unknown> | undefined;
  withheld: string[] | undefined;
  last: { outcome: WasmSubmissionOutcome; values: Record<string, unknown> } | undefined;
}

/** The most UTF-8 bytes of test text one request may carry: 256 KiB. */
export function kernelFormTestOpMaxBytes(): number {
  return 262144;
}

/** The most scenarios one request may run. */
export function kernelFormTestOpMaxScenarios(): number {
  return 200;
}

/** The most statements one scenario may hold: the runner's `FORM_TEST_MAX_STEPS`, a literal here because the kernel reads no module constant (the tests pin the two). */
export function kernelFormTestOpMaxSteps(): number {
  return 1000;
}

/** The length of `text` in UTF-8 bytes, a lone surrogate counted as the replacement character it encodes to. */
export function kernelFormTestOpUtf8Bytes(text: string): number {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    if (unit < 0x80) {
      bytes += 1;
    } else if (unit < 0x800) {
      bytes += 2;
    } else if (
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      at + 1 < text.length &&
      text.charCodeAt(at + 1) >= 0xdc00 &&
      text.charCodeAt(at + 1) <= 0xdfff
    ) {
      bytes += 4;
      at += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * The definition's own test entries, read as `readFormTests` reads them: a missing or malformed
 * `tests` is none, an entry needs a non-empty string `id` and a string `source`, and a repeated
 * id is dropped (the first wins).
 */
export function kernelFormTestOpEntries(definition: FormDefinition): FormTestOpSource[] {
  const entries: FormTestOpSource[] = [];
  const configuration = kernelOwn(definition as unknown as Record<string, unknown>, "tests");
  if (!kernelIsPlainRecord(configuration) || !Array.isArray(configuration.scenarios)) {
    return entries;
  }
  const seen = kernelRecord() as Record<string, true>;
  const listed: unknown[] = configuration.scenarios;
  for (let at = 0; at < listed.length; at += 1) {
    const entry = listed[at];
    if (
      !kernelIsPlainRecord(entry) ||
      typeof entry.id !== "string" ||
      entry.id === "" ||
      typeof entry.source !== "string"
    ) {
      continue;
    }
    if (kernelOwn(seen, entry.id) === true) {
      continue;
    }
    seen[entry.id] = true;
    entries.push({ id: entry.id, text: entry.source });
  }
  return entries;
}

/** A parse problem as the report carries it: the problem, and the entry it is in when it came from the definition. */
export function kernelFormTestOpProblem(problem: FormTestProblem, id: string | undefined): Record<string, unknown> {
  const entry: Record<string, unknown> = {};
  if (id !== undefined) {
    entry.id = id;
  }
  entry.code = problem.code;
  entry.line = problem.line;
  entry.start = problem.start;
  entry.end = problem.end;
  if (problem.params !== undefined) {
    entry.params = problem.params;
  }
  return entry;
}

/**
 * Every source parsed alone, as the builder's panel (one entry, one block) and the CLI (a
 * sidecar source) read them. A definition entry with problems, no block, or a second block runs
 * nothing; a name an earlier entry took is a `duplicateName` problem and the entry still runs.
 * The sidecar text runs nothing when it has a problem. Scenarios come back in source order.
 */
export function kernelFormTestOpParse(
  sources: FormTestOpSource[],
  sidecar: boolean,
  signatures: FormulaFunctionSignature[]
): { scenarios: Array<{ id?: string; scenario: FormTestScenario }>; problems: Record<string, unknown>[] } {
  const scenarios: Array<{ id?: string; scenario: FormTestScenario }> = [];
  const problems: Record<string, unknown>[] = [];
  const taken = kernelRecord() as Record<string, true>;
  for (let s = 0; s < sources.length; s += 1) {
    const source = sources[s] as FormTestOpSource;
    const parsed = kernelParseFormTests(source.text, signatures);
    if (sidecar) {
      if (parsed.problems.length > 0) {
        for (let p = 0; p < parsed.problems.length; p += 1) {
          problems.push(kernelFormTestOpProblem(parsed.problems[p] as FormTestProblem, undefined));
        }
        continue;
      }
      for (let c = 0; c < parsed.scenarios.length; c += 1) {
        scenarios.push({ scenario: parsed.scenarios[c] as FormTestScenario });
      }
      continue;
    }
    const found: FormTestProblem[] = parsed.problems.slice();
    if (parsed.scenarios.length === 0 && found.length === 0) {
      found.push({ code: "expectedName", line: 1, start: 0, end: 0 });
    }
    const second = parsed.scenarios[1];
    if (second !== undefined) {
      found.push({ code: "stepOutsideTest", line: second.line, start: second.span.start, end: second.nameSpan.end });
    }
    const scenario = parsed.scenarios[0];
    if (scenario === undefined || found.length > 0) {
      for (let p = 0; p < found.length; p += 1) {
        problems.push(kernelFormTestOpProblem(found[p] as FormTestProblem, source.id));
      }
      continue;
    }
    if (kernelOwn(taken, scenario.name) === true) {
      problems.push(
        kernelFormTestOpProblem(
          {
            code: "duplicateName",
            line: scenario.nameSpan.line,
            start: scenario.nameSpan.start,
            end: scenario.nameSpan.end,
            params: { name: scenario.name }
          },
          source.id
        )
      );
    }
    taken[scenario.name] = true;
    scenarios.push(source.id !== undefined ? { id: source.id, scenario } : { scenario });
  }
  return { scenarios, problems };
}

/** The engine's English validation messages (`DEFAULT_VALIDATION_MESSAGES`), as a literal the kernel can read. */
export function kernelFormTestOpMessagesEn(): Record<string, string> {
  return {
    required: "This field is required",
    minLength: "Enter at least {minLength} characters",
    maxLength: "Enter no more than {maxLength} characters",
    pattern: "Enter a value in the expected format",
    fileType: "{file} is not a type of file this field accepts",
    maxFileSize: "{file} is larger than the {maxFileSizeLabel} this field accepts",
    number: "Enter a number",
    date: "Enter a real date",
    dateIncomplete: "Enter a complete date",
    "date.year": "Enter the year in four digits",
    "number.min": "Enter a number of {min} or more",
    "number.max": "Enter a number of {max} or less",
    "date.min": "Enter a date on or after {min}",
    "date.max": "Enter a date on or before {max}",
    text: "Enter text",
    checkbox: "Tick the box or leave it unticked",
    "field.locked": "This answer cannot be changed",
    "field.lockedByServer": "This answer can no longer be changed",
    file: "Upload a file",
    fileCount: "Too many files: the most allowed is {maxFiles}",
    fileSize: "This file could not be read. Choose it again",
    "file.sizeMismatch": "This file could not be read. Choose it again",
    "file.storage": "This file could not be read. Choose it again",
    "option.notAllowed": "Choose one of the options offered",
    "option.sourceUnavailable": "This answer could not be checked. Try again later.",
    "journey.server-unavailable": "We could not check your answers. Try again.",
    "journey.exit": "You cannot send this form with these answers.",
    "journey.unknown": "This version of the form cannot be sent. Reload the page and try again.",
    "wasm.values-missing": "Your answers could not be checked. Try again.",
    "fold.unsettled":
      "Your answers could not be checked: some questions depend on each other. Change an answer and try again.",
    "map.unsettled":
      "Your answers could not be checked: some questions depend on each other. Change an answer and try again.",
    "validator.failed": "This answer could not be checked. Try again later.",
    rule: "Check this answer",
    "rows.min": "Too few rows filled in: fill in at least {min}.",
    "rows.max": "Too many rows: at most {max}."
  };
}

/** The codes the engine raises itself (`ENGINE_VALIDATION_CODES`), which it words over a raiser's message. */
export function kernelFormTestOpEngineCodes(): string[] {
  return [
    "required",
    "minLength",
    "maxLength",
    "pattern",
    "fileType",
    "maxFileSize",
    "fileSize",
    "file.sizeMismatch",
    "file.storage",
    "file",
    "fileCount",
    "text",
    "checkbox",
    "field.locked",
    "field.lockedByServer",
    "number",
    "number.min",
    "number.max",
    "date",
    "date.min",
    "date.max",
    "dateIncomplete",
    "date.year",
    "rule",
    "rows.min",
    "rows.max"
  ];
}

/** The codes a field's declared limits raise, whose own message outranks the engine's (`HOST_WORDED_CODES`). */
export function kernelFormTestOpHostWordedCodes(): string[] {
  return ["required", "minLength", "maxLength", "pattern", "fileType", "maxFileSize"];
}

/**
 * `defaultValidationMessage` with no language pack (the kernel holds no binding): the
 * definition's `texts` translation of the engine's sentence for `code` in `locale`
 * (`texts › messages › <code>`, through {@link kernelResolveText}), else the English; `undefined`
 * for a code the engine does not word.
 */
export function kernelFormTestOpDefaultMessage(
  code: string,
  locale: string,
  translations?: unknown
): string | undefined {
  const english = kernelFormTestOpMessagesEn();
  if (!Object.prototype.hasOwnProperty.call(english, code)) {
    return undefined;
  }
  return kernelResolveText(
    english[code] as string,
    { kind: "texts", owner: "messages", path: [code] },
    locale,
    translations
  );
}

/** What a limit's code says with no parameters to fill its template (`PARAMETERLESS_WORDING`). */
export function kernelFormTestOpParameterless(code: string): string | undefined {
  const table: Record<string, string> = {
    minLength: "This answer is too short",
    maxLength: "This answer is too long",
    fileType: "This type of file is not accepted by this field",
    maxFileSize: "This file is too large for this field"
  };
  return Object.prototype.hasOwnProperty.call(table, code) ? table[code] : undefined;
}

/** `interpolate`: `{name}` tokens filled from the parameters, a string or number only; any other token kept as written. */
export function kernelFormTestOpInterpolate(message: string, parameters: Record<string, unknown> | undefined): string {
  if (!parameters) {
    return message;
  }
  return message.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, function (token: string, name: string): string {
    const value = parameters[name];
    return typeof value === "string" || typeof value === "number" ? String(value) : token;
  });
}

/**
 * `readValidationMessages` with its `translate` (core/localization/validation-messages.ts): a
 * configuration's `messages` map, its string entries under a non-blank code, each
 * worded for `locale` through the definition's `translations` at the message's address — the
 * form's own (`form › messages › code`) on the root, where `ownerId` is absent, else
 * `components › ownerId › messages › code` — then the field's `patternMessage` standing in for
 * `pattern` when the map has no entry of its own, worded at `components › ownerId ›
 * patternMessage` (on the root it stays as authored, as the browser leaves it).
 */
export function kernelFormTestOpOwnMessages(
  configuration: unknown,
  ownerId: string | undefined,
  locale: string,
  translations: unknown
): Record<string, string> | undefined {
  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
    return undefined;
  }
  const read = configuration as Record<string, unknown>;
  const catalog = kernelRecord() as Record<string, string>;
  const messages = read.messages;
  if (messages && typeof messages === "object" && !Array.isArray(messages)) {
    const keys = Object.keys(messages);
    for (let k = 0; k < keys.length; k += 1) {
      const code = keys[k] as string;
      const text = (messages as Record<string, unknown>)[code];
      if (code.trim().length > 0 && typeof text === "string") {
        const address: KernelTextAddress =
          ownerId === undefined
            ? { kind: "form", path: ["messages", code] }
            : { kind: "components", owner: ownerId, path: ["messages", code] };
        catalog[code] = kernelResolveText(text, address, locale, translations);
      }
    }
  }
  if (kernelOwn(catalog, "pattern") === undefined && typeof read.patternMessage === "string") {
    catalog.pattern =
      ownerId !== undefined
        ? kernelResolveText(
            read.patternMessage,
            { kind: "components", owner: ownerId, path: ["patternMessage"] },
            locale,
            translations
          )
        : read.patternMessage;
  }
  return Object.keys(catalog).length > 0 ? catalog : undefined;
}

/**
 * Each component's catalog as the renderer layers it (`messageCatalogs` in the driver), worded
 * for `locale`: its own over its containers' over the form's, walked in document order with an
 * explicit stack. The root's messages are the form's own (no owner id), every other node's its
 * component's. A repeated id keeps the last one walked, as a map set in that order does.
 */
export function kernelFormTestOpCatalogs(
  root: ComponentNode,
  locale: string,
  translations: unknown
): Record<string, Record<string, string> | undefined> {
  const catalogs = kernelRecord() as Record<string, Record<string, string> | undefined>;
  const stack: Array<{ node: ComponentNode; inherited: Record<string, string> | undefined }> = [
    { node: root, inherited: undefined }
  ];
  while (stack.length > 0) {
    const item = stack.pop() as { node: ComponentNode; inherited: Record<string, string> | undefined };
    const own = kernelFormTestOpOwnMessages(
      item.node.configuration,
      item.node === root ? undefined : item.node.id,
      locale,
      translations
    );
    let layered: Record<string, string> | undefined;
    if (own !== undefined || item.inherited !== undefined) {
      layered = kernelRecord() as Record<string, string>;
      const layers = [own, item.inherited];
      for (let l = 0; l < layers.length; l += 1) {
        const layer = layers[l];
        if (layer === undefined) {
          continue;
        }
        const keys = Object.keys(layer);
        for (let k = 0; k < keys.length; k += 1) {
          if (kernelOwn(layered, keys[k] as string) === undefined) {
            layered[keys[k] as string] = layer[keys[k] as string] as string;
          }
        }
      }
      if (Object.keys(layered).length === 0) {
        layered = undefined;
      }
    }
    Object.defineProperty(catalogs, item.node.id, {
      value: layered,
      writable: true,
      enumerable: true,
      configurable: true
    });
    const pending: Array<{ node: ComponentNode; inherited: Record<string, string> | undefined }> = [];
    const children: unknown = item.node.children;
    const slots = children !== undefined && children !== null ? Object.keys(children) : [];
    for (let s = 0; s < slots.length; s += 1) {
      const list = (item.node.children as Record<string, ComponentNode[]>)[slots[s] as string];
      if (!Array.isArray(list)) {
        continue;
      }
      for (let c = 0; c < list.length; c += 1) {
        pending.push({ node: list[c] as ComponentNode, inherited: layered });
      }
    }
    for (let p = pending.length - 1; p >= 0; p -= 1) {
      stack.push(pending[p] as { node: ComponentNode; inherited: Record<string, string> | undefined });
    }
  }
  return catalogs;
}

/**
 * The catalogs for `locale`, worked out the first time a snapshot asks for that locale and kept
 * on the shared state (a scenario may switch locale; every scenario reads the same definition):
 * each component's layered catalog, and the root's own for an error that names no component.
 */
export function kernelFormTestOpCatalogsFor(
  shared: FormTestOpShared,
  locale: string
): { catalogs: Record<string, Record<string, string> | undefined>; root: Record<string, string> | undefined } {
  const known = kernelOwn(shared.catalogs, locale);
  if (known !== undefined) {
    return known;
  }
  const translations = kernelOwn(shared.definition as unknown as Record<string, unknown>, "translations");
  const worded = {
    catalogs: kernelFormTestOpCatalogs(shared.definition.root, locale, translations),
    root: kernelFormTestOpOwnMessages(shared.definition.root.configuration, undefined, locale, translations)
  };
  Object.defineProperty(shared.catalogs, locale, {
    value: worded,
    writable: true,
    enumerable: true,
    configurable: true
  });
  return worded;
}

/**
 * `resolveValidationMessage`: the catalog's entry (already worded for the locale), the engine's
 * wording (the definition's `texts` translation of it in `translations`, else the English), the
 * raiser's message, in the engine's order for the code.
 */
export function kernelFormTestOpMessage(
  error: WasmValidationError,
  catalog: Record<string, string> | undefined,
  locale: string,
  translations?: unknown
): string {
  const code = error.code;
  const parameters = (error as { parameters?: Record<string, unknown> }).parameters;
  const message = (error as { message?: unknown }).message;
  const raised = typeof message === "string" ? message : undefined;
  const entry: unknown = catalog !== undefined ? kernelOwn(catalog, code) : undefined;
  const resolved = typeof entry === "string" ? entry : undefined;
  const engine = kernelFormTestOpDefaultMessage(code, locale, translations);
  const engineFits =
    engine !== undefined && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(kernelFormTestOpInterpolate(engine, parameters));
  let text: string;
  if (kernelFormTestOpHostWordedCodes().indexOf(code) >= 0) {
    text = resolved ?? raised ?? (engineFits ? engine : kernelFormTestOpParameterless(code)) ?? code;
  } else if (kernelFormTestOpEngineCodes().indexOf(code) >= 0) {
    text = resolved ?? (engineFits ? engine : undefined) ?? raised ?? engine ?? code;
  } else {
    text = resolved ?? raised ?? engine ?? code;
  }
  return kernelFormTestOpInterpolate(text, parameters);
}

/** The locales the form offers, as `setLocale` checks a request against them (`supportedLocaleCodes`): codes trimmed, blanks dropped. */
export function kernelFormTestOpLocales(localization: unknown): string[] {
  const codes: string[] = [];
  const listed = kernelIsPlainRecord(localization) ? localization.supportedLocales : undefined;
  if (!Array.isArray(listed)) {
    return codes;
  }
  for (let at = 0; at < listed.length; at += 1) {
    const entry: unknown = listed[at];
    const code = kernelIsPlainRecord(entry) && typeof entry.code === "string" ? entry.code.trim() : "";
    if (code.length > 0) {
      codes.push(code);
    }
  }
  return codes;
}

/** Whether a finite number (`Number.isFinite`, no coercion). */
export function kernelFormTestOpFinite(value: unknown): boolean {
  return typeof value === "number" && isFinite(value);
}

/**
 * Whether a PDF layout is one the renderer's reader keeps (`validatePdfLayout`), read as far as
 * the kernel needs to choose one: an id, a generated layout's `pdf-document` root and rendition
 * map, a template layout's source, field mappings and areas. A malformed `conformance`,
 * `attachments` or `signature` block, which the reader also refuses, is not read here.
 */
export function kernelFormTestOpLayoutUsable(layout: unknown): boolean {
  if (!kernelIsPlainRecord(layout) || typeof layout.id !== "string" || layout.id.trim() === "") {
    return false;
  }
  if (layout.kind === "generated") {
    const root = layout.root;
    if (
      !kernelIsPlainRecord(root) ||
      typeof root.id !== "string" ||
      typeof root.type !== "string" ||
      root.type !== "pdf-document"
    ) {
      return false;
    }
    return layout.renditionDefaults === undefined || kernelIsPlainRecord(layout.renditionDefaults);
  }
  if (layout.kind !== "template") {
    return false;
  }
  const template = layout.template;
  if (!kernelIsPlainRecord(template) || typeof template.storage !== "string" || template.storage === "") {
    return false;
  }
  if (template.storage === "base64" && typeof template.data !== "string") {
    return false;
  }
  if (!Array.isArray(layout.fields)) {
    return false;
  }
  for (let f = 0; f < layout.fields.length; f += 1) {
    const mapping: unknown = layout.fields[f];
    if (!kernelIsPlainRecord(mapping) || typeof mapping.pdfField !== "string" || mapping.pdfField === "") {
      return false;
    }
    if (!kernelIsPlainRecord(mapping.source) || typeof mapping.source.kind !== "string") {
      return false;
    }
  }
  if (layout.areas === undefined) {
    return true;
  }
  if (!Array.isArray(layout.areas)) {
    return false;
  }
  const ids = kernelRecord() as Record<string, true>;
  for (let a = 0; a < layout.areas.length; a += 1) {
    const area: unknown = layout.areas[a];
    if (
      !kernelIsPlainRecord(area) ||
      typeof area.id !== "string" ||
      area.id.trim() === "" ||
      kernelOwn(ids, area.id) === true
    ) {
      return false;
    }
    ids[area.id] = true;
    if (typeof area.page !== "number" || !isFinite(area.page) || Math.floor(area.page) !== area.page || area.page < 1) {
      return false;
    }
    const rect = area.rect;
    if (
      !kernelIsPlainRecord(rect) ||
      !kernelFormTestOpFinite(rect.x) ||
      !kernelFormTestOpFinite(rect.y) ||
      !kernelFormTestOpFinite(rect.width) ||
      !kernelFormTestOpFinite(rect.height) ||
      (rect.width as number) <= 0 ||
      (rect.height as number) <= 0
    ) {
      return false;
    }
    if (!kernelIsPlainRecord(area.source) || typeof area.source.kind !== "string") {
      return false;
    }
    if (area.field !== undefined) {
      if (!kernelIsPlainRecord(area.field)) {
        return false;
      }
      const name = area.field.name;
      if (name !== undefined && (typeof name !== "string" || name.trim() === "" || name.indexOf("..") >= 0)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Whether a layout condition's tree is one the evaluator can run all the way down
 * (`isEvaluableExpression`, a plugin's call accepted as `withPluginCallsMasked` accepts it), walked
 * with an explicit stack.
 */
export function kernelFormTestOpEvaluable(expression: unknown, builtins: string[], pluginNames: string[]): boolean {
  const stack: unknown[] = [expression];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!kernelIsPlainRecord(node)) {
      return false;
    }
    switch (node.kind) {
      case "literal":
        if (!(
          node.value === null ||
          typeof node.value === "string" ||
          typeof node.value === "number" ||
          typeof node.value === "boolean"
        )) {
          return false;
        }
        break;
      case "path":
        if (!(typeof node.path === "string" && node.path.length > 0)) {
          return false;
        }
        break;
      case "unary":
        if (node.operator !== "not") {
          return false;
        }
        stack.push(node.operand);
        break;
      case "binary":
      case "logical":
      case "arithmetic": {
        let operators = ["add", "subtract", "multiply", "divide"];
        if (node.kind === "binary") {
          operators = ["eq", "neq", "gt", "gte", "lt", "lte"];
        } else if (node.kind === "logical") {
          operators = ["and", "or"];
        }
        if (typeof node.operator !== "string" || operators.indexOf(node.operator) < 0) {
          return false;
        }
        stack.push(node.left, node.right);
        break;
      }
      case "call":
        if (
          typeof node.name !== "string" ||
          (builtins.indexOf(node.name) < 0 && pluginNames.indexOf(node.name) < 0) ||
          !Array.isArray(node.args)
        ) {
          return false;
        }
        for (let a = 0; a < node.args.length; a += 1) {
          stack.push(node.args[a]);
        }
        break;
      case "if":
        if (!Array.isArray(node.cases)) {
          return false;
        }
        for (let c = 0; c < node.cases.length; c += 1) {
          const entry: unknown = node.cases[c];
          if (!kernelIsPlainRecord(entry)) {
            return false;
          }
          stack.push(entry.when, entry.then);
        }
        if (node.else !== undefined) {
          stack.push(node.else);
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

/**
 * The PDF layout the answers choose (`selectPdfLayoutForValues`): the first usable
 * layout whose `when` holds over the answers keyed by component id (the schema's keys only, read
 * as JSON carries them), else the declared default, else the first; `undefined` when the form
 * declares none.
 */
export function kernelFormTestOpLayout(
  shared: FormTestOpShared,
  byPath: Record<string, unknown>,
  today: string | undefined,
  builtins: string[]
): string | undefined {
  let values: Record<string, unknown> | undefined;
  for (let l = 0; l < shared.layouts.length; l += 1) {
    const layout = shared.layouts[l] as Record<string, unknown>;
    if (layout.when === undefined || layout.when === null) {
      continue;
    }
    const expression = kernelRuleExpression(layout.when, kernelParseFormula, shared.signatures);
    if (expression === undefined || !kernelFormTestOpEvaluable(expression, builtins, shared.pluginNames)) {
      continue;
    }
    if (values === undefined) {
      values = kernelRecord() as Record<string, unknown>;
      const answers = kernelJsonAnswers(kernelPartitionValues(byPath, shared.authored).known);
      const owners = kernelComponentIdsByPath(shared.authored);
      const owned: Array<{ ids: string[]; value: unknown }> = [];
      const keys = Object.keys(answers);
      for (let k = 0; k < keys.length; k += 1) {
        const ids = kernelOwn(owners, keys[k] as string);
        if (ids !== undefined && ids.length > 0) {
          owned.push({ ids, value: answers[keys[k] as string] });
        } else {
          kernelFormTestServerPut(values, keys[k] as string, answers[keys[k] as string]);
        }
      }
      for (let o = 0; o < owned.length; o += 1) {
        const item = owned[o] as { ids: string[]; value: unknown };
        for (let i = 0; i < item.ids.length; i += 1) {
          kernelFormTestServerPut(values, item.ids[i] as string, item.value);
        }
      }
      // Each section's entries as one list under its id, laid over last (`kernelRekeyById`).
      const sections = kernelSectionEntries(answers, kernelCollectionOwners(kernelTreeIndex(shared.authored)));
      const sectionIds = Object.keys(sections);
      for (let s = 0; s < sectionIds.length; s += 1) {
        kernelFormTestServerPut(values, sectionIds[s] as string, sections[sectionIds[s] as string]);
      }
    }
    const context: RuleEvaluationContext = { values, regexCache: { refuseRisky: true } };
    if (today !== undefined) {
      context.today = today;
    }
    if (shared.functions !== undefined) {
      context.functions = shared.functions;
    }
    let holds: boolean;
    try {
      holds = kernelEvaluateExpression(expression, context) === true;
    } catch {
      holds = false;
    }
    if (holds) {
      return layout.id as string;
    }
  }
  const pdf = kernelOwn(shared.definition as unknown as Record<string, unknown>, "pdf");
  const named =
    kernelIsPlainRecord(pdf) && typeof pdf.defaultLayoutId === "string" && pdf.defaultLayoutId !== ""
      ? pdf.defaultLayoutId
      : undefined;
  if (named !== undefined) {
    for (let l = 0; l < shared.layouts.length; l += 1) {
      if ((shared.layouts[l] as Record<string, unknown>).id === named) {
        return named;
      }
    }
  }
  const first = shared.layouts[0];
  return first !== undefined ? (first.id as string) : undefined;
}

/** A JSON value as the wire carries it: keys in code-unit order, `undefined` dropped, as the ABI serialises a context and an outcome. */
export function kernelFormTestOpWire(value: unknown): unknown {
  const text = kernelStableStringify(value) as string | undefined;
  return text === undefined ? undefined : JSON.parse(text);
}

/** What every scenario of the request reads, worked out once: the kernel driver's setup. */
export function kernelFormTestOpShare(
  definition: FormDefinition,
  formulaErrors: unknown,
  signatures: FormulaFunctionSignature[],
  functions: Record<string, (args: unknown[]) => unknown> | undefined,
  validators: readonly KernelValidator[],
  run: FormTestOpRun,
  rowsCap?: unknown
): FormTestOpShared {
  const authored = kernelNormalizeDataGrids(definition.root);
  const word = typeof formulaErrors === "string" ? formulaErrors : undefined;
  const policy = kernelFormulaPolicy(authored.configuration, word);
  const base = kernelPrepareDefinition(authored, undefined, undefined, undefined, signatures);
  const used = kernelRulesInventory(definition, kernelParseFormula, signatures).functionsUsed;
  const layouts: Record<string, unknown>[] = [];
  const pdf = kernelOwn(definition as unknown as Record<string, unknown>, "pdf");
  if (kernelIsPlainRecord(pdf) && Array.isArray(pdf.layouts)) {
    for (let l = 0; l < pdf.layouts.length; l += 1) {
      if (kernelFormTestOpLayoutUsable(pdf.layouts[l])) {
        layouts.push(pdf.layouts[l] as Record<string, unknown>);
      }
    }
  }
  return {
    definition,
    authored,
    wireForm: kernelFormTestOpWire(definition.root),
    wireTranslations: kernelFormTestOpWire(kernelOwn(definition as unknown as Record<string, unknown>, "translations")),
    wireKinds: kernelFormTestOpWire(kernelOwn(definition as unknown as Record<string, unknown>, "kinds")),
    policy,
    formulaErrors: word,
    rowsCap: typeof rowsCap === "number" ? rowsCap : undefined,
    signatures,
    functions,
    pluginNames: functions !== undefined ? Object.keys(functions) : [],
    validators,
    run,
    // One definition, and one more per journey a scenario picks: the cache keeps the compile
    // between the runs of every scenario (invisible to an outcome, as the hosts' caches are).
    cache: kernelCreatePreparedCache(8, 4000000),
    base,
    index: kernelFormTestServerIndex(base.root),
    readsClock: used.indexOf("today") >= 0 || used.indexOf("age") >= 0,
    locales: kernelFormTestOpLocales(definition.localization),
    problems: kernelCompileDefinition(
      authored,
      definition.journey,
      definition.pdf,
      kernelParseFormula,
      signatures,
      undefined
    ).problems,
    catalogs: kernelRecord(),
    layouts
  };
}

/** A fresh walk for one scenario, as a new kernel driver starts. */
export function kernelFormTestOpState(shared: FormTestOpShared): FormTestOpState {
  const localization = shared.definition.localization;
  const locale =
    kernelIsPlainRecord(localization) && typeof localization.defaultLocale === "string"
      ? localization.defaultLocale
      : "en";
  return {
    shared,
    prepared: shared.base,
    answers: kernelFormTestServerAnswers(),
    navigation: { page: undefined, completed: [] },
    journey: undefined,
    wireJourney: undefined,
    foldJourney: undefined,
    pageOrder: [],
    today: undefined,
    hostContext: undefined,
    wireHostContext: undefined,
    locale,
    optionSnapshot: undefined,
    wireOptions: undefined,
    shown: [],
    verdict: undefined,
    submitted: undefined,
    withheld: undefined,
    last: undefined
  };
}

/** A kernel run over the current answers, the context and the outcome crossing JSON as they cross the ABI; `page` asks for a page's scope. */
export function kernelFormTestOpRun(
  state: FormTestOpState,
  page: string | undefined
): { outcome: WasmSubmissionOutcome; values: Record<string, unknown> } {
  const shared = state.shared;
  const values = kernelFormTestServerValues(state.answers);
  const context: Record<string, unknown> = {
    form: shared.wireForm,
    values: kernelFormTestOpWire(values),
    locale: state.locale,
    reportFold: true
  };
  const formId: unknown = shared.definition.id;
  if (formId !== undefined) {
    context.formId = formId;
  }
  if (shared.wireTranslations !== undefined) {
    context.translations = shared.wireTranslations;
  }
  if (shared.wireKinds !== undefined) {
    context.kinds = shared.wireKinds;
  }
  if (state.journey !== undefined) {
    context.journey = state.wireJourney;
    if (page !== undefined) {
      context.page = page;
    }
  }
  if (state.today !== undefined) {
    context.today = state.today;
  }
  if (state.hostContext !== undefined) {
    context.hostContext = state.wireHostContext;
  }
  if (shared.formulaErrors !== undefined) {
    context.formulaErrors = shared.formulaErrors;
  }
  if (shared.rowsCap !== undefined) {
    context.rowsCap = shared.rowsCap;
  }
  if (state.optionSnapshot !== undefined) {
    context.optionSnapshot = state.wireOptions;
  }
  const ran = shared.run(
    context as unknown as Parameters<FormTestOpRun>[0],
    shared.validators,
    shared.functions,
    shared.signatures,
    shared.cache
  );
  const outcome = kernelFormTestOpWire(ran) as WasmSubmissionOutcome;
  state.last = { outcome, values };
  return state.last;
}

/** The last run, made again when the answers moved since. */
export function kernelFormTestOpCurrent(state: FormTestOpState): {
  outcome: WasmSubmissionOutcome;
  values: Record<string, unknown>;
} {
  return state.last !== undefined ? state.last : kernelFormTestOpRun(state, undefined);
}

/** After an answer changed: the run is stale, and with a journey the page and completed pages follow the new path. */
export function kernelFormTestOpAnswersChanged(state: FormTestOpState): void {
  state.last = undefined;
  if (state.journey !== undefined) {
    const fresh = kernelFormTestOpRun(state, undefined);
    kernelFormTestServerReconcile(state.navigation, fresh.outcome.trace, state.pageOrder);
  }
}

/** A page's check: the run, the errors it keeps to the page, and the errors on show replaced within the page. */
export function kernelFormTestOpCheckPage(
  state: FormTestOpState,
  page: string
): { blocks: boolean; trace: JourneyTrace | undefined; withheld: string[] | undefined } {
  const checked = kernelFormTestOpRun(state, page);
  const scope = checked.outcome.pageComponentIds;
  const found = kernelFormTestServerPageErrors(checked.outcome.errors, scope);
  state.shown = kernelFormTestServerKeepShown(state.shown, found, scope);
  return {
    blocks: kernelFormTestServerAnyBlocking(found),
    trace: checked.outcome.trace,
    withheld: checked.outcome.withheld !== undefined ? checked.outcome.withheld.slice() : undefined
  };
}

/** The kernel's fold over answers as the run takes them (the same normalise, partition, day and functions). */
export function kernelFormTestOpFold(state: FormTestOpState, values: Record<string, unknown>): KernelSubmissionFold {
  return kernelFoldSubmission(
    state.prepared.root,
    kernelFormTestServerFoldValues(state.prepared, values, undefined),
    state.foldJourney,
    kernelFormTestServerEvaluation(
      state.prepared,
      state.today,
      state.shared.functions,
      state.hostContext,
      state.shared.rowsCap
    ),
    state.prepared
  );
}

/** What a data grid's bound formulas come to over the answers as they stand, when the grid at `collection` has one. */
export function kernelFormTestOpRowBounds(
  state: FormTestOpState,
  collection: string
): Record<string, { min?: unknown; max?: unknown }> | undefined {
  const index = state.shared.index;
  const id = kernelOwn(index.collections, collection);
  const node = id === undefined ? undefined : kernelOwn(index.nodeById, id);
  const rules =
    node !== undefined && node.type === "dataGrid"
      ? (node.rules as Record<string, unknown> | null | undefined)
      : undefined;
  if (
    rules === undefined ||
    rules === null ||
    (kernelOwn(rules, "minRows") === undefined && kernelOwn(rules, "maxRows") === undefined)
  ) {
    return undefined;
  }
  return kernelFormTestOpFold(state, kernelFormTestServerValues(state.answers)).rowBounds;
}

/** The givens, checked in the order written: the kernel driver's `start`. */
export function kernelFormTestOpStart(
  state: FormTestOpState,
  givens: FormTestGiven[]
): undefined | { error: FormTestStartError; params?: Record<string, unknown> } | { skip: FormTestSkipReason } {
  const shared = state.shared;
  const definition = shared.definition;
  let journeyGiven: string | undefined;
  const snapshot = kernelRecord() as Record<string, unknown>;
  let anyOptions = false;
  let hostContext: Record<string, unknown> | undefined;
  for (let g = 0; g < givens.length; g += 1) {
    const given = givens[g] as FormTestGiven;
    if (given.key === "today") {
      state.today = given.value;
    } else if (given.key === "locale") {
      if (shared.locales.length > 0 && shared.locales.indexOf(given.value) < 0) {
        return { error: "scenario.badGiven", params: { given: "locale", locale: given.value } };
      }
      state.locale = given.value;
    } else if (given.key === "journey") {
      const named = kernelFormTestServerSelectJourney(definition.journey, given.value);
      if (named.error !== undefined) {
        return { error: named.error, params: { journey: given.value } };
      }
      journeyGiven = given.value;
    } else if (given.key === "host") {
      // The scenario's host values are the runs' host context, as a server supplies one.
      if (hostContext === undefined) {
        hostContext = kernelRecord() as Record<string, unknown>;
      }
      kernelFormTestServerHostValue(hostContext, given.name, given.value);
    } else {
      const id = kernelFormTestServerComponentIdOf(shared.index, given.path);
      const node = id !== undefined ? kernelOwn(shared.index.nodeById, id) : undefined;
      const sourceId = node !== undefined ? kernelOptionSourceId(node.configuration) : undefined;
      if (sourceId === undefined) {
        return {
          error: "scenario.badGiven",
          params: { given: "options", path: given.path, reason: id === undefined ? "unknownField" : "noSource" }
        };
      }
      const items: Array<{ value: string }> = [];
      for (let v = 0; v < given.values.length; v += 1) {
        items.push({ value: String(given.values[v]) });
      }
      kernelFormTestServerPut(snapshot, sourceId, items);
      anyOptions = true;
    }
  }
  state.optionSnapshot = anyOptions ? (Object.assign({}, snapshot) as KernelOptionSnapshot) : undefined;
  state.wireOptions = anyOptions ? kernelFormTestOpWire(state.optionSnapshot) : undefined;
  const selected = kernelFormTestServerSelectJourney(definition.journey, journeyGiven);
  if (shared.readsClock && state.today === undefined) {
    return { error: "scenario.clockUnset" };
  }
  if (shared.policy === "fail" && shared.problems.length > 0) {
    const problems: Array<Record<string, unknown>> = [];
    for (let p = 0; p < shared.problems.length && p < 5; p += 1) {
      const problem = shared.problems[p] as FormulaProblem;
      problems.push({ code: problem.code, where: problem.where });
    }
    return { error: "scenario.formulaInvalid", params: { problems } };
  }
  state.hostContext = hostContext;
  state.wireHostContext = hostContext !== undefined ? kernelFormTestOpWire(hostContext) : undefined;
  state.journey = selected.journey;
  state.wireJourney = selected.journey !== undefined ? kernelFormTestOpWire(selected.journey) : undefined;
  state.pageOrder = kernelFormTestServerPageOrder(state.journey);
  kernelFormTestServerSeedRows(state.answers, shared.index, shared.rowsCap);
  if (state.journey !== undefined) {
    state.prepared = kernelPrepareDefinition(shared.authored, state.journey, undefined, undefined, shared.signatures);
    state.foldJourney = kernelIsJourney(state.prepared.journey) ? state.prepared.journey : undefined;
    const opened = kernelFormTestOpRun(state, undefined);
    kernelFormTestServerReconcile(state.navigation, opened.outcome.trace, state.pageOrder);
  }
  return undefined;
}

/** One action, as the kernel driver performs it; a row action the form turns down comes back as a coded refusal. */
export function kernelFormTestOpPerform(state: FormTestOpState, action: FormTestAction): FormTestRefusal | undefined {
  const shared = state.shared;
  const index = shared.index;
  switch (action.kind) {
    case "set": {
      // A write past the last row adds rows up to it, as the runtime does; never past the most a
      // person could add (the grid's maximum, else the cap every collection is drawn to), which
      // an add row is held to: the write refuses it, worded as the add's `rows.max`.
      const rowParts = kernelRowKeyParts(action.path, index.lists);
      const limit =
        rowParts !== undefined
          ? kernelFormTestServerRowLimit(
              index,
              rowParts.collection,
              kernelFormTestOpRowBounds(state, rowParts.collection),
              shared.rowsCap
            )
          : undefined;
      const id = kernelFormTestServerComponentIdOf(index, action.path);
      const node = id !== undefined ? kernelOwn(index.nodeById, id) : undefined;
      if (kernelFormTestServerNotScalar(node !== undefined ? node.type : undefined, action.value)) {
        const params = kernelRecord() as Record<string, unknown>;
        params.path = action.path;
        return { refused: "value.notScalar", params };
      }
      const offered = kernelFormTestServerOffered(node, state.optionSnapshot);
      if (
        !kernelFormTestServerWrite(
          state.answers,
          index.lists,
          action.path,
          kernelFormTestServerAnswerFor(node !== undefined ? node.type : undefined, action.value, offered),
          limit
        )
      ) {
        const params = kernelRecord() as Record<string, unknown>;
        params.path = rowParts !== undefined ? rowParts.collection : action.path;
        params.max = limit;
        return { refused: "rows.max", params };
      }
      kernelFormTestOpAnswersChanged(state);
      return undefined;
    }
    case "clear":
      kernelFormTestServerWrite(state.answers, index.lists, action.path, undefined);
      kernelFormTestOpAnswersChanged(state);
      return undefined;
    case "addRow": {
      // A list in a cell that holds one value is refused as the `set` of it is, before the row is made.
      const held = kernelOwn(state.answers.rows, action.path);
      const notScalar = kernelFormTestServerRowNotScalar(
        action.path,
        held !== undefined ? held.length : 0,
        action.values,
        function (path: string): string | undefined {
          const id = kernelFormTestServerComponentIdOf(index, path);
          const node = id !== undefined ? kernelOwn(index.nodeById, id) : undefined;
          return node !== undefined ? node.type : undefined;
        }
      );
      if (notScalar !== undefined) {
        const params = kernelRecord() as Record<string, unknown>;
        params.path = notScalar;
        return { refused: "value.notScalar", params };
      }
      const refusal = kernelFormTestServerRowRefusal(
        state.answers,
        index,
        action.path,
        "add",
        -1,
        kernelFormTestOpRowBounds(state, action.path),
        shared.rowsCap
      );
      if (refusal !== undefined) {
        return { refused: refusal.refused, params: Object.assign({}, refusal.params) };
      }
      const cells = kernelFormTestServerRowAnswers(
        action.path,
        held !== undefined ? held.length : 0,
        action.values,
        function (path: string, value: FormTestValue): unknown {
          const id = kernelFormTestServerComponentIdOf(index, path);
          const node = id !== undefined ? kernelOwn(index.nodeById, id) : undefined;
          return kernelFormTestServerAnswerFor(
            node !== undefined ? node.type : undefined,
            value,
            kernelFormTestServerOffered(node, state.optionSnapshot)
          );
        }
      );
      kernelFormTestServerAddRow(state.answers, index.lists, action.path, cells);
      kernelFormTestOpAnswersChanged(state);
      return undefined;
    }
    case "removeRow": {
      const refusal = kernelFormTestServerRowRefusal(state.answers, index, action.path, "remove", action.index);
      if (refusal !== undefined) {
        return { refused: refusal.refused, params: Object.assign({}, refusal.params) };
      }
      kernelFormTestServerRemoveRow(state.answers, index.lists, action.path, action.index);
      kernelFormTestOpAnswersChanged(state);
      return undefined;
    }
    case "continue": {
      const page = state.navigation.page;
      if (state.journey === undefined || page === undefined) {
        return undefined;
      }
      const authoredPage = kernelFormTestServerPage(state.journey, page);
      if (authoredPage !== undefined && authoredPage.kind === "exit") {
        return undefined;
      }
      let trace = kernelFormTestOpCurrent(state).outcome.trace;
      if (kernelFormTestServerNextPage(trace, page) === undefined) {
        return undefined;
      }
      let validate = true;
      if (kernelFormTestServerDeferred(state.journey, authoredPage)) {
        const scoped = kernelFormTestOpRun(state, page);
        validate = kernelFormTestServerShownBlocks(state.shown, scoped.outcome.pageComponentIds);
        trace = scoped.outcome.trace;
      }
      if (validate) {
        const checked = kernelFormTestOpCheckPage(state, page);
        if (checked.blocks) {
          return undefined;
        }
        trace = checked.trace;
      }
      // On the way back from a Change link: the first page not yet completed, else the review page.
      const returning = kernelFormTestServerReturning(state.journey, trace, state.navigation);
      const target = returning !== undefined ? returning : kernelFormTestServerNextPage(trace, page);
      if (target === undefined) {
        return undefined;
      }
      kernelFormTestServerComplete(state.navigation, page);
      kernelFormTestServerMove(state.navigation, target, returning !== undefined);
      return undefined;
    }
    case "back": {
      if (state.journey === undefined) {
        return undefined;
      }
      const trace = kernelFormTestOpCurrent(state).outcome.trace;
      const returning = kernelFormTestServerReturning(state.journey, trace, state.navigation);
      const target =
        returning !== undefined &&
        state.navigation.page !== undefined &&
        state.navigation.completed.indexOf(state.navigation.page) >= 0
          ? returning
          : kernelFormTestServerBackPage(trace, state.navigation.page);
      if (target !== undefined) {
        kernelFormTestServerMove(state.navigation, target, returning !== undefined);
      }
      return undefined;
    }
    case "goTo": {
      if (state.journey === undefined || action.page === state.navigation.page) {
        return undefined;
      }
      const trace = kernelFormTestOpCurrent(state).outcome.trace;
      if (trace !== undefined && journeyReachable(trace, state.navigation.completed, action.page)) {
        kernelFormTestServerMove(state.navigation, action.page, false);
      }
      return undefined;
    }
    case "change": {
      const judged = kernelFormTestOpCurrent(state);
      const ownership = state.journey === undefined ? undefined : kernelFormTestOpFold(state, judged.values).ownership;
      return kernelFormTestServerChange(
        state.journey,
        state.navigation,
        judged.outcome.trace,
        ownership !== undefined ? ownership.pagesOf : undefined,
        kernelFormTestServerComponentIdOf(index, action.path),
        action.path
      );
    }
    case "check": {
      state.submitted = undefined;
      if (state.journey !== undefined && state.navigation.page !== undefined) {
        const checked = kernelFormTestOpCheckPage(state, state.navigation.page);
        state.verdict = checked.blocks ? "refused" : "accepted";
        state.withheld = checked.withheld;
        return undefined;
      }
      const checked = kernelFormTestOpRun(state, undefined);
      state.shown = checked.outcome.errors;
      state.withheld = checked.outcome.withheld !== undefined ? checked.outcome.withheld.slice() : undefined;
      state.verdict = kernelFormTestServerAnyBlocking(checked.outcome.errors) ? "refused" : "accepted";
      return undefined;
    }
    case "submit": {
      const judged = kernelFormTestOpRun(state, undefined);
      const outcome = judged.outcome;
      state.shown = outcome.errors;
      state.verdict = outcome.values !== undefined ? "accepted" : "refused";
      state.submitted = outcome.values !== undefined ? Object.assign({}, outcome.values) : undefined;
      state.withheld = outcome.withheld !== undefined ? outcome.withheld.slice() : undefined;
      // A send refused on a review page stays there, as the runtime's `revealErrorPage` does.
      const onReview = kernelFormTestServerOnReview(state.journey, state.navigation.page, outcome.trace);
      if (state.verdict === "refused" && state.journey !== undefined && !onReview) {
        const ownership = kernelFormTestOpFold(state, judged.values).ownership;
        const revealed = kernelFormTestServerRevealPage(
          outcome.errors,
          index,
          ownership !== undefined ? ownership.pagesOf : undefined,
          outcome.trace
        );
        if (revealed !== undefined) {
          kernelFormTestServerMove(state.navigation, revealed, false);
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/** The snapshot an expectation is judged on: the kernel driver's `snapshot`, its messages worded and its layout chosen in the kernel. */
export function kernelFormTestOpSnapshot(state: FormTestOpState, builtins: string[]): FormTestSnapshot {
  const shared = state.shared;
  const index = shared.index;
  const judged = kernelFormTestOpCurrent(state);
  const outcome = judged.outcome;
  const folded = kernelFormTestOpFold(state, judged.values);
  const effective = kernelFormTestServerEffective(folded, outcome.effectiveState);
  let byPath = outcome.values;
  if (byPath === undefined) {
    byPath = outcome.submittable !== undefined ? outcome.submittable : {};
  }
  const reasons = kernelFormTestServerUnreplayable(index, outcome, state.today, state.hostContext !== undefined);
  const errors: FormTestSnapshotError[] = [];
  for (let e = 0; e < state.shown.length; e += 1) {
    const error = state.shown[e] as WasmValidationError;
    const worded = kernelFormTestOpCatalogsFor(shared, state.locale);
    const owned = error.componentId !== undefined ? kernelOwn(worded.catalogs, error.componentId) : undefined;
    const translations = kernelOwn(shared.definition as unknown as Record<string, unknown>, "translations");
    errors.push(
      kernelFormTestServerSnapshotError(
        error,
        kernelFormTestOpMessage(error, owned !== undefined ? owned : worded.root, state.locale, translations)
      )
    );
  }
  const snapshot: FormTestSnapshot = {
    effective,
    required: kernelFormTestServerRequired(folded, effective),
    values: folded.idValues,
    byPath,
    errors,
    rows: kernelFormTestServerRowCounts(state.answers, index.lists),
    unreplayable: reasons,
    pages: state.journey !== undefined ? state.pageOrder.slice() : []
  };
  const traceReason =
    state.journey !== undefined
      ? kernelFormTestServerMarkTrace(state.foldJourney, index, folded.ownership, reasons)
      : undefined;
  if (traceReason !== undefined) {
    kernelFormTestServerCloseReads(index, reasons);
    snapshot.traceUnreplayable = traceReason;
  }
  const verdictReason = kernelFormTestServerVerdictReason(index, reasons, traceReason);
  if (verdictReason !== undefined) {
    snapshot.verdictUnreplayable = verdictReason;
  }
  if (state.journey !== undefined && state.navigation.page !== undefined) {
    snapshot.page = state.navigation.page;
  }
  if (outcome.trace !== undefined) {
    snapshot.trace = outcome.trace;
  }
  if (state.verdict !== undefined) {
    snapshot.verdict = state.verdict;
  }
  if (state.submitted !== undefined) {
    snapshot.submitted = state.submitted;
  }
  if (state.withheld !== undefined) {
    snapshot.withheld = state.withheld.slice();
  }
  if (shared.layouts.length > 0) {
    const chosen = kernelFormTestOpLayout(shared, byPath, state.today, builtins);
    if (chosen !== undefined) {
      snapshot.layout = chosen;
    }
  }
  return snapshot;
}

/**
 * What a scenario's steps come to (the runner's `scenarioOutcome`): any failed step fails it,
 * else any error makes it an error, else one whose every expectation skipped is skipped with the
 * first skip's code, else it passed.
 */
export function kernelFormTestOpOutcome(steps: FormTestStepResult[]): {
  status: FormTestScenarioStatus;
  reason?: string;
} {
  let error = false;
  let expectations = 0;
  let skipped = 0;
  let firstSkip: string | undefined;
  for (let s = 0; s < steps.length; s += 1) {
    const step = steps[s] as FormTestStepResult;
    if (step.status === "failed") {
      return { status: "failed" };
    }
    if (step.status === "error") {
      error = true;
    }
    if (step.status === "passed" || step.status === "skipped") {
      expectations += 1;
    }
    if (step.status === "skipped") {
      skipped += 1;
      if (firstSkip === undefined) {
        firstSkip = step.code;
      }
    }
  }
  if (error) {
    return { status: "error" };
  }
  if (expectations > 0 && skipped === expectations) {
    return firstSkip === undefined ? { status: "skipped" } : { status: "skipped", reason: firstSkip };
  }
  return { status: "passed" };
}

/** A thrown value as the runner words it (`messageOf`). */
export function kernelFormTestOpThrown(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * One scenario walked as `runFormTestScenario` walks it over a fresh kernel driver: `skip` first,
 * then the givens, then each statement in order, one snapshot serving a run of expectations and
 * taken again after the next action. A row action the form refuses ends the walk as
 * `action.refused`; anything that throws ends it as `action.failed` or `snapshot.failed`.
 */
export function kernelFormTestOpScenario(
  scenario: FormTestScenario,
  shared: FormTestOpShared,
  builtins: string[]
): FormTestScenarioResult {
  if (scenario.skip !== undefined) {
    return { name: scenario.name, status: "skipped", reason: scenario.skip, steps: [] };
  }
  const state = kernelFormTestOpState(shared);
  try {
    const started = kernelFormTestOpStart(state, scenario.givens);
    if (started !== undefined) {
      if ("skip" in started) {
        return { name: scenario.name, status: "skipped", reason: started.skip, steps: [] };
      }
      const failed: FormTestScenarioResult = { name: scenario.name, status: "error", reason: started.error, steps: [] };
      if (started.params !== undefined) {
        failed.params = started.params;
      }
      return failed;
    }
  } catch {
    return { name: scenario.name, status: "error", reason: "action.failed", steps: [] };
  }
  const steps: FormTestStepResult[] = [];
  let snapshot: FormTestSnapshot | undefined;
  const context = {
    componentIdOf: function (path: string): string | undefined {
      const id = kernelFormTestServerComponentIdOf(shared.index, path);
      if (id !== undefined && path.indexOf("[") === -1 && kernelOwn(shared.index.entryFields, id) === true) {
        return undefined;
      }
      return id;
    },
    typeOf: function (componentId: string): string | undefined {
      const node = kernelOwn(shared.index.nodeById, componentId);
      return node !== undefined ? node.type : undefined;
    },
    evaluate: function (expression: Expression, values: Record<string, unknown>): unknown {
      const evaluation: RuleEvaluationContext = { values, regexCache: { refuseRisky: true } };
      if (state.hostContext !== undefined) {
        evaluation.hostContext = state.hostContext;
      }
      if (state.today !== undefined) {
        evaluation.today = state.today;
      }
      if (shared.functions !== undefined) {
        evaluation.functions = shared.functions;
      }
      return kernelEvaluateExpression(expression, evaluation);
    }
  };
  for (let at = 0; at < scenario.steps.length; at += 1) {
    const statement = scenario.steps[at] as FormTestStatement;
    const acting = statement.kind.indexOf("expect") !== 0;
    try {
      if (acting) {
        snapshot = undefined;
        const refusal = kernelFormTestOpPerform(state, statement as FormTestAction);
        if (refusal !== undefined) {
          const params: Record<string, unknown> = { action: statement.kind, reason: refusal.refused };
          if (refusal.params !== undefined) {
            const keys = Object.keys(refusal.params);
            for (let k = 0; k < keys.length; k += 1) {
              if (keys[k] !== "action" && keys[k] !== "reason") {
                params[keys[k] as string] = refusal.params[keys[k] as string];
              }
            }
          }
          steps.push({ line: statement.line, status: "error", code: "action.refused", params });
          break;
        }
        steps.push({ line: statement.line, status: "ran" });
        continue;
      }
      if (snapshot === undefined) {
        snapshot = kernelFormTestOpSnapshot(state, builtins);
      }
      steps.push(kernelFormTestJudge(statement as FormTestExpectation, snapshot, context));
    } catch (error) {
      steps.push({
        line: statement.line,
        status: "error",
        code: acting ? "action.failed" : "snapshot.failed",
        params: { message: kernelFormTestOpThrown(error) }
      });
      break;
    }
  }
  const outcome = kernelFormTestOpOutcome(steps);
  return outcome.reason === undefined
    ? { name: scenario.name, status: outcome.status, steps }
    : { name: scenario.name, status: outcome.status, reason: outcome.reason, steps };
}

/**
 * The `test` op: a form's tests run on the kernel's reading.
 * `tests` is sidecar text (one or more `test` blocks); absent (or `null`), the definition's own
 * `tests.scenarios` are run, one block per entry. The answer lists every scenario (its entry's
 * `id`, its name, its header line, what it came to and its steps, the runner's shape), the
 * counts, and every parse problem. Refused as `invalid_request`: `tests` that is not text, more
 * than 256 KiB of test text (the sidecar, or the entries together), more than 200 scenarios, a
 * scenario of more than 1,000 statements; and, before any of those is read, a definition past a
 * size cap (`where: "definition"`, `limit`: `kernelInspectDefinition` gates first). No clock: a form that reads the day needs `given today`
 * in each scenario (`scenario.clockUnset`). `functions` and `validators` are the host's plugins,
 * as a run gets them; without them a plugin's rule reads as the run would read it unwired.
 * The request's `rowsCap` is the host's row cap, as a run's `context.rowsCap`: every run of every
 * scenario is made under it and no scenario adds a row past it. Absent (or `null`), the default;
 * anything but a positive safe integer is `invalid_request` (`where: "rowsCap"`).
 */
export function kernelFormTestOp(
  request: Record<string, unknown>,
  definition: FormDefinition,
  signatures: FormulaFunctionSignature[],
  builtins: string[] | undefined,
  run: FormTestOpRun,
  functions?: Record<string, (args: unknown[]) => unknown>,
  validators?: readonly KernelValidator[]
): DefinitionInspectResponse {
  const tests = request.tests;
  if (tests !== undefined && tests !== null && typeof tests !== "string") {
    return kernelInspectError("invalid_request", "The tests are text: one or more test blocks");
  }
  const rowsCap = request.rowsCap;
  if (rowsCap !== undefined && rowsCap !== null && kernelRowsCap(rowsCap) !== rowsCap) {
    return kernelInspectError("invalid_request", "rowsCap is a whole number of rows above 0", "rowsCap");
  }
  const sidecar = typeof tests === "string";
  const sources: FormTestOpSource[] = sidecar ? [{ text: tests as string }] : kernelFormTestOpEntries(definition);
  let bytes = 0;
  for (let s = 0; s < sources.length; s += 1) {
    bytes += kernelFormTestOpUtf8Bytes((sources[s] as FormTestOpSource).text);
  }
  if (bytes > kernelFormTestOpMaxBytes()) {
    return kernelInspectError(
      "invalid_request",
      "The tests are more than " + kernelFormTestOpMaxBytes() + " bytes of text (" + bytes + ")",
      sidecar ? "tests" : "definition.tests",
      kernelFormTestOpMaxBytes()
    );
  }
  // The names the parser checks a call against are the program's own, as for a run.
  const parsed = kernelFormTestOpParse(sources, sidecar, signatures);
  if (parsed.scenarios.length > kernelFormTestOpMaxScenarios()) {
    return kernelInspectError(
      "invalid_request",
      "The tests hold more than " + kernelFormTestOpMaxScenarios() + " scenarios (" + parsed.scenarios.length + ")",
      "scenarios",
      kernelFormTestOpMaxScenarios()
    );
  }
  for (let c = 0; c < parsed.scenarios.length; c += 1) {
    const scenario = (parsed.scenarios[c] as { scenario: FormTestScenario }).scenario;
    if (scenario.steps.length > kernelFormTestOpMaxSteps()) {
      return kernelInspectError(
        "invalid_request",
        "A scenario holds more than " +
          kernelFormTestOpMaxSteps() +
          " statements (" +
          scenario.steps.length +
          ", line " +
          scenario.line +
          ")",
        "steps",
        kernelFormTestOpMaxSteps()
      );
    }
  }
  const names = Array.isArray(builtins) ? builtins : [];
  const report: FormTestOpReport = {
    scenarios: [],
    summary: { total: 0, passed: 0, failed: 0, skipped: 0, error: 0 },
    problems: parsed.problems as unknown as FormTestOpReport["problems"]
  };
  if (parsed.scenarios.length > 0) {
    const shared = kernelFormTestOpShare(
      definition,
      request.formulaErrors,
      signatures,
      functions,
      Array.isArray(validators) ? validators : [],
      run,
      rowsCap
    );
    for (let c = 0; c < parsed.scenarios.length; c += 1) {
      const item = parsed.scenarios[c] as { id?: string; scenario: FormTestScenario };
      const result = kernelFormTestOpScenario(item.scenario, shared, names);
      const entry: FormTestOpScenarioReport = {
        name: result.name,
        line: item.scenario.line,
        status: result.status,
        steps: result.steps
      };
      if (item.id !== undefined) {
        entry.id = item.id;
      }
      if (result.reason !== undefined) {
        entry.reason = result.reason;
      }
      if (result.params !== undefined) {
        entry.params = result.params;
      }
      report.scenarios.push(entry);
      report.summary[result.status] += 1;
    }
  }
  report.summary.total = report.scenarios.length;
  return { ok: true, op: "test", report };
}

/** The `test` op, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_FORM_TEST_OP_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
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
  kernelFormTestOp
];
