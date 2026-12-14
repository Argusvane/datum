/**
 * Required and visibility: the server's fold over a submission (`kernelFoldSubmission`, which
 * hands the browser-free fold of `core/state/submittable-fold.ts` the journey's path and
 * placements), what it reports beside the verdict (the answers worked out in the browser, a
 * page's components, the pages that read the clock), the journey and presentation shapes the
 * kernel accepts, and which errors the fold lets through.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_FOLD_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import {
  kernelRecord,
  kernelOwn,
  kernelCompiledRule,
  kernelFoldInSection,
  kernelJsonAnswers,
  kernelFoldSubmittable,
  kernelFoldCollectionOwner,
  kernelFoldRelaxUnreplayable,
  kernelFoldHoldsOwnAnswer,
  kernelFoldStateAt,
  kernelFoldRowShape,
  kernelSettleWithheld,
  kernelPutBackWithheld,
  kernelRuleSkipped,
  type KernelFoldResult,
  type KernelFoldInput
} from "../../../core/state/submittable-fold.js";
import type { JourneyOwnership } from "../../../core/journey/journey-types.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  kernelExprReadPaths,
  kernelExprReadsClock,
  kernelEvaluateExpression,
  type RuleEvaluationContext
} from "../../../core/rules/evaluator/evaluator.js";
import type { Expression } from "../../../core/expressions/expression.js";
import type { Journey } from "../../../core/schema/journey.js";
// The path engine is read here alone among the kernel's readings ({@link kernelFoldSubmission},
// which hands the browser-free fold its path and placements, and the clock pages of a journey).
import {
  journeyOwnership,
  journeyPath,
  journeyPlacements,
  journeyRuleTree
} from "../../../core/journey/journey-path.js";
import { kernelRuleRunsOn, kernelTreeReadsRow, kernelRuleRun } from "../../../core/expressions/compile.js";
import type { EffectiveNodeState } from "../../../core/state/effective-state.js";
import {
  kernelClaimsData,
  kernelTreeIndex,
  kernelValuePaths,
  kernelComponentIdsByPath,
  kernelKnownKeyShapes,
  kernelDefinesKey,
  kernelConfigurationOf,
  type KernelKeyMemo
} from "./data-scope.js";
import { kernelPreparedGet, type KernelPrepared } from "./prepared.js";
import { kernelRowFields } from "./field-constraints.js";
import {
  kernelRecomputeCalculations,
  kernelCalculationReadsKey,
  kernelCollectionOwners,
  kernelResolveSemanticState,
  kernelRuleRequired,
  kernelRuleValid,
  kernelRuleRowBound
} from "./rules.js";
import type { KernelEvaluation, KernelValidationError } from "../portable-kernel.js";

/** The fold over a submission, with what the kernel worked out for itself before it. */
export interface KernelSubmissionFold extends KernelFoldResult {
  /** Value paths whose calculation came out other than submitted, in document order. */
  recalculated: string[];
  /** False when the calculations did not settle within their bound (a cycle among them). */
  calculationsConverged: boolean;
  /** When they did not settle, the calculations that feed one another (a cycle ends where it began) or are still moving. */
  calculationCycle?: string[];
  /** The components their `requiredWhen`, not their flag, made required, in document order. */
  requiredByRule: string[];
  /**
   * Value paths of the submitted answers that were worked out in the browser and are kept as
   * sent ({@link kernelClientDerived}), in document order; empty when there is none.
   */
  clientDerived: string[];
  /** The journey's ownership — what each page places — when there is a journey. */
  ownership?: JourneyOwnership;
  /**
   * The components whose server-side rules or calculation read the clock, in
   * document order: a rule the server applies (`run` both or server) that names `today()` or
   * `age()`, whether or not a day was given; empty when there is none.
   */
  clockDependent: string[];
  /**
   * The components whose `server` or `server-secret` rules this fold applied, in
   * document order: a state rule, a required rule read where the fold reads one, a calculation
   * worked out here; empty when there is none.
   */
  serverRules: string[];
  /**
   * The components whose own `visibleWhen` this side could not replay, in
   * document order: such a component and its descendants are treated as hidden for requiredness
   * ({@link kernelFoldRelaxUnreplayable}); empty when there is none.
   */
  visibilitySkipped: string[];
}

/**
 * The answers a submission carries that were worked out in the browser and that this side
 * kept as sent, as value paths in document order:
 *
 * 1. the target of each worked-out value in use (`ownership.workedOutOf`) whose answer is
 *    submitted — its page on the path, or its answer kept off it by `offPathValues: "retain"` —
 *    computed by the browser from a presentation's own fields, which are never sent, so no
 *    server can work it out again;
 * 2. each calculation kept unrecomputed while a value was there (`unreproduced`, from
 *    {@link kernelRecomputeCalculations}) and still submitted;
 * 3. each calculation that reads one of these, directly or through another calculation: its
 *    result is worked out here, but from an answer taken on trust.
 *
 * Only a submitted answer is listed — the list describes the judged values — but one the fold
 * withheld still counts as what a calculation read: a result worked out from an answer taken
 * on trust is listed whether or not that answer is itself submitted (a target on a page the
 * path skips, say, that a calculation on no page reads).
 *
 * Every one of them is still held to the form's own rules — required, format, plugin checks —
 * like any answer; the list says which of the judged values a host should not read as verified
 * arithmetic. An alias is never listed: its answer is the person's. A `null` or withheld
 * answer is not a value. A calculation inside a repeating section is listed by an entry's key
 * (`items[0].total`): when that entry's was kept as sent, when it reads an answer of its own entry
 * taken on trust (`row.`), or when it reads a form-level one; and one that reads a section with
 * such an entry (`sum(pluck(items, "total"))`) is followed through it, given the form's `rows`
 * (the section fields and the collection owners). The kernel reads no own node's rule and no
 * worked-out value's expression for this: only which form fields a presentation says it works out.
 */
export function kernelClientDerived(
  ownership: JourneyOwnership | undefined,
  fold: { submittable: Record<string, unknown> },
  unreproduced: readonly string[],
  index: { order: string[]; nodeById: Record<string, ComponentNode>; parentOf: Record<string, string> },
  pathOf: Record<string, string>,
  idsByPath: Record<string, string[]>,
  rows?: {
    rowFields: Record<string, { collection: string; suffix: string }>;
    collectionOwners: Record<string, string>;
  }
): string[] {
  // The value paths taken on trust, submitted or not; and what a calculation's read names them
  // by: the ids of the components stored there.
  const trusted = kernelRecord() as Record<string, true>;
  const names = kernelRecord() as Record<string, true>;
  // The entries' keys taken on trust, in the order they were found.
  const entryOrder: string[] = [];
  let found = false as boolean;
  function submitted(path: string): boolean {
    const value = kernelOwn(fold.submittable, path);
    return value !== undefined && value !== null;
  }
  function add(path: string): void {
    trusted[path] = true;
    found = true;
    if (path.indexOf("[") >= 0) {
      entryOrder.push(path);
      // A read of the section reads its entries: one taken on trust makes the section a name of one.
      const section = rows !== undefined ? kernelFoldCollectionOwner(rows.collectionOwners, path) : undefined;
      if (section !== undefined) {
        names[section] = true;
      }
      return;
    }
    const ids = kernelOwn(idsByPath, path);
    if (ids !== undefined && ids.length > 0) {
      for (const id of ids) {
        names[id] = true;
      }
    } else {
      names[path] = true;
    }
  }
  const workedOutOf = ownership !== undefined ? ownership.workedOutOf : undefined;
  if (workedOutOf !== undefined) {
    for (const nodeId of Object.keys(workedOutOf)) {
      const target = kernelOwn(workedOutOf, nodeId);
      if (typeof target === "string") {
        add(kernelOwn(pathOf, target) ?? target);
      }
    }
  }
  for (const path of unreproduced) {
    add(path);
  }
  if (!found) {
    return [];
  }

  // The calculations that read one of them, to a fixpoint: a pass per calculation at most.
  const calculations: ComponentNode[] = [];
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (
      node !== undefined &&
      id !== index.order[0] &&
      node.rules &&
      node.rules.value &&
      kernelCompiledRule(node.rules.value) !== undefined &&
      node.collection === undefined &&
      kernelClaimsData(node) &&
      !kernelFoldInSection(id, index.nodeById, index.parentOf)
    ) {
      calculations.push(node);
    }
  }
  // The calculations of a section's entries, and each one's submitted keys (`items[0].total`, …).
  const rowCalculations: ComponentNode[] = [];
  const keysOf = kernelRecord() as Record<string, string[]>;
  if (rows !== undefined) {
    const byShape = kernelRecord() as Record<string, string>;
    for (const id of index.order) {
      const node = kernelOwn(index.nodeById, id);
      const field = kernelOwn(rows.rowFields, id);
      if (
        node !== undefined &&
        field !== undefined &&
        node.rules &&
        node.rules.value &&
        kernelCompiledRule(node.rules.value) !== undefined &&
        kernelClaimsData(node)
      ) {
        rowCalculations.push(node);
        keysOf[id] = [];
        byShape[field.collection + "[]" + field.suffix] = id;
      }
    }
    for (const key of Object.keys(fold.submittable)) {
      const shape = kernelFoldRowShape(key);
      const id = shape !== undefined ? kernelOwn(byShape, shape) : undefined;
      if (id !== undefined) {
        (keysOf[id] as string[]).push(key);
      }
    }
  }
  /** Whether a read (not a scope's) names a value taken on trust: the whole path as a key first, else its leading segment. */
  function namesTrusted(read: string): boolean {
    let name = read;
    if (name.startsWith("ancestor.")) {
      name = name.slice("ancestor.".length);
    } else if (
      name === "component" ||
      name.startsWith("component.") ||
      name.startsWith("row.") ||
      name.startsWith("host.")
    ) {
      return false;
    }
    const dot = name.indexOf(".");
    return kernelOwn(names, name) === true || (dot > 0 && kernelOwn(names, name.slice(0, dot)) === true);
  }
  const bound = calculations.length + rowCalculations.length;
  let changed = bound > 0;
  for (let pass = 0; pass <= bound && changed; pass += 1) {
    changed = false;
    for (const node of rowCalculations) {
      const expression = kernelCompiledRule((node.rules as { value: unknown }).value) as Expression;
      const readsList = kernelExprReadPaths(expression);
      let all = false;
      for (const read of readsList) {
        if (namesTrusted(read)) {
          all = true;
          break;
        }
      }
      for (const key of keysOf[node.id] as string[]) {
        if (kernelOwn(trusted, key) === true) {
          continue;
        }
        let reads = all;
        // `row.x` in this entry: the entry's own answer at `x`.
        const entry = key.slice(0, key.indexOf("]") + 1);
        for (let at = 0; !reads && at < readsList.length; at += 1) {
          const read = readsList[at] as string;
          reads = read.startsWith("row.") && kernelOwn(trusted, entry + "." + read.slice(4)) === true;
        }
        if (reads) {
          add(key);
          changed = true;
        }
      }
    }
    for (const node of calculations) {
      const path = kernelOwn(pathOf, node.id) ?? node.id;
      if (kernelOwn(trusted, path) === true) {
        continue;
      }
      let reads = false;
      for (const read of kernelExprReadPaths(
        kernelCompiledRule((node.rules as { value: unknown }).value) as Expression
      )) {
        if (namesTrusted(read)) {
          reads = true;
          break;
        }
      }
      if (reads) {
        add(path);
        changed = true;
      }
    }
  }

  const out: string[] = [];
  for (const id of index.order) {
    const path = kernelOwn(pathOf, id) ?? id;
    if (kernelOwn(trusted, path) === true && submitted(path) && out.indexOf(path) < 0) {
      out.push(path);
    }
  }
  // An entry's calculation taken on trust is listed by its entry's key, after the
  // rest, in the order it was found (`unreproduced` first). A data key holds no bracket, so a key
  // with one is an entry's.
  const entryKeys = kernelRecord() as Record<string, true>;
  for (const path of entryOrder) {
    if (kernelOwn(entryKeys, path) !== true && submitted(path)) {
      entryKeys[path] = true;
      out.push(path);
    }
  }
  return out;
}

/**
 * The form components in scope for one page of a journey, in document order: those
 * the page lists, with their subtrees, and those its own nodes reference, fill or work out
 * — the same ownership the path is worked out with. What a page's check answers
 * for: a host keeps the errors on these components, and those on no component at all bar
 * `journey.exit`. The submissions service works the same list out in-process (`pageScope`);
 * a host with no engine of its own asks for it with `context.page`. Never an own node's id:
 * no error this side raises names one.
 */
export function kernelPageComponentIds(ownership: JourneyOwnership, pageId: string): string[] {
  const ids: string[] = [];
  for (const id of ownership.order) {
    const pages = kernelOwn(ownership.pagesOf, id);
    if (pages !== undefined && pages.indexOf(pageId) >= 0) {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * The ids of the pages any of whose routes' `when` reads the clock (`today()`, `age()`), in
 * page order. A day-less run refuses a journey with any (`journey.clockDependent`).
 */
export function kernelJourneyClockPages(journey: Journey): string[] {
  const ids: string[] = [];
  for (let at = 0; at < journey.pages.length; at += 1) {
    const page = journey.pages[at] as Journey["pages"][number];
    let reads = false;
    for (const route of page.routes ?? []) {
      if (reads) {
        break;
      }
      const routeTree = route.when === undefined ? undefined : journeyRuleTree(route.when);
      reads = routeTree !== undefined && kernelExprReadsClock(routeTree);
    }
    if (reads) {
      ids.push(page.id);
    }
  }
  return ids;
}

/**
 * The submittable fold (`core/state/submittable-fold.ts`) over what was submitted:
 * the calculations worked out again ({@link kernelRecomputeCalculations}), the tree indexed the
 * kernel's way, a repeating section's entries judged by the section
 * ({@link kernelCollectionOwners}), rules resolved by {@link kernelResolveSemanticState}, each
 * `requiredWhen` by {@link kernelRuleRequired}, and, with a journey, the path worked
 * out from the values — never taken from the client. The browser runs the same fold over the
 * same answers, so both land on the same states, the same requiredness and the same
 * submittable values. The answers are read as the envelope carries them (`kernelJsonAnswers`),
 * so values handed in-process — never through JSON — judge as the sandbox's would; the rules,
 * the journey and the calculations read only the keys the schema defines
 * ({@link kernelDefinesKey}), whatever the unknown-field mode kept. So under `keep` a key the
 * schema does not define — an own answer's `@` key, one spelled like a button's or a
 * fieldset's id — is stored as sent and read by nothing: the verdict is `strip`'s.
 */
export function kernelFoldSubmission(
  root: ComponentNode,
  values: Record<string, unknown>,
  journey: Journey | undefined,
  evaluation?: KernelEvaluation,
  prepared?: KernelPrepared,
  keyMemo?: KernelKeyMemo
): KernelSubmissionFold {
  const today = evaluation !== undefined ? evaluation.today : undefined;
  const functions = evaluation !== undefined ? evaluation.functions : undefined;
  // A route condition that reads the clock is listed under `clockDependent` by the id of the page
  // the route leaves, with or without a day. With no day given the run refuses the submission
  // (`journey.clockDependent`, {@link runKernel}): the server cannot replay
  // such a condition, and no path it guessed would be the person's.
  const clockPages = journey !== undefined ? kernelJourneyClockPages(journey) : [];
  const index = kernelPreparedGet(prepared, root, "tree", () => kernelTreeIndex(root));
  const pathOf = kernelPreparedGet(prepared, root, "pathOf", () => kernelValuePaths(root));
  const idsByPath = kernelPreparedGet(prepared, root, "idsByPath", () => kernelComponentIdsByPath(root, pathOf));
  const knownShapes = kernelPreparedGet(prepared, root, "knownShapes", () => kernelKnownKeyShapes(root));
  // The calculations work over the defined keys alone; a key kept unread goes back in its place
  // afterwards, for the fold to pass through as it stands.
  const answers = kernelJsonAnswers(values);
  const defined = kernelRecord() as Record<string, unknown>;
  const definedMemo = keyMemo !== undefined ? keyMemo.defined : (kernelRecord() as Record<string, boolean>);
  const shapesMemo = keyMemo !== undefined ? keyMemo.shapes : (kernelRecord() as Record<string, string | false>);
  let keptUnread = false;
  for (const key of Object.keys(answers)) {
    if (kernelDefinesKey(knownShapes, key, definedMemo, shapesMemo)) {
      defined[key] = answers[key];
    } else {
      keptUnread = true;
    }
  }
  /** `values` without the keys of `left`. */
  function without(values: Record<string, unknown>, left: Record<string, true>): Record<string, unknown> {
    const out = kernelRecord() as Record<string, unknown>;
    for (const key of Object.keys(values)) {
      if (kernelOwn(left, key) !== true) {
        out[key] = values[key];
      }
    }
    return out;
  }
  // The calculations worked out over the answers less `withheld` (the first round leaves none out),
  // and the values the fold reads with them. A
  // withheld answer is no input to a calculation but stays in the fold's input:
  // the fold decides afresh each round whether the path still skips it, so a key withheld
  // once is not withheld for good. A calculation's own result is never put back as it was sent.
  function calculate(withheld: Record<string, true> | undefined) {
    const live = withheld === undefined ? answers : without(answers, withheld);
    const liveDefined = withheld === undefined ? defined : without(defined, withheld);
    const worked = kernelRecomputeCalculations(
      root,
      keptUnread ? liveDefined : live,
      index,
      pathOf,
      idsByPath,
      evaluation,
      prepared
    );
    let folded = worked.values;
    if (keptUnread) {
      folded = kernelRecord() as Record<string, unknown>;
      for (const key of Object.keys(live)) {
        folded[key] = kernelDefinesKey(knownShapes, key, definedMemo, shapesMemo) ? worked.values[key] : live[key];
      }
      for (const key of Object.keys(worked.values)) {
        if (!Object.prototype.hasOwnProperty.call(folded, key)) {
          folded[key] = worked.values[key];
        }
      }
    }
    if (withheld !== undefined && Object.keys(withheld).length > 0) {
      const workedOut = worked.workedOut ?? (kernelRecord() as Record<string, true>);
      folded = kernelPutBackWithheld(answers, folded, withheld, function (key: string): boolean {
        return kernelOwn(workedOut, key) === true;
      });
    }
    return { worked, folded };
  }
  const first = calculate(undefined);
  let calculations = first.worked;
  let foldValues = first.folded;
  // With a journey, what each page places: its components, and what its own nodes reference,
  // fill or work out — worked out once, for the fold, the list of client-derived
  // answers and a page's scope alike.
  const ownership = journey !== undefined ? journeyOwnership(root, journey) : undefined;
  const input: KernelFoldInput = {
    order: index.order,
    nodeById: index.nodeById,
    parentOf: index.parentOf,
    values: foldValues,
    pathOf,
    idsByPath,
    collectionOwners: kernelPreparedGet(prepared, root, "collectionOwners", () => kernelCollectionOwners(index)),
    rowFields: kernelPreparedGet(prepared, root, "rowFields", () => kernelRowFields(root)),
    resolve: function (node, idValues, pathValues, row) {
      return kernelResolveSemanticState(node, idValues, pathValues, pathOf, index.parentOf, evaluation, row);
    },
    ruleRequired: function (node, idValues, pathValues, row) {
      return kernelRuleRequired(node, idValues, pathValues, pathOf, index.parentOf, evaluation, row);
    },
    ruleValid: function (node, idValues, pathValues, row) {
      return kernelRuleValid(node, idValues, pathValues, pathOf, index.parentOf, evaluation, row);
    },
    ruleRowBound: function (node, key, idValues, pathValues) {
      return kernelRuleRowBound(node, key, idValues, pathValues, pathOf, index.parentOf, evaluation);
    },
    defines: function (key) {
      return kernelDefinesKey(knownShapes, key, definedMemo, shapesMemo);
    }
  };
  if (today !== undefined) {
    input.today = today;
  }
  if (evaluation !== undefined && evaluation.rowsCap !== undefined) {
    input.rowsCap = evaluation.rowsCap;
  }
  if (journey !== undefined && ownership !== undefined) {
    input.journey = {
      journey,
      ownership,
      // The fold takes the path engine as input: this side hands it the spliced one.
      path: journeyPath,
      place: journeyPlacements,
      evaluate: function (expression, view, day) {
        if (evaluation !== undefined) {
          evaluation.where = "journey:" + journey.id;
        }
        const context: RuleEvaluationContext = { values: view };
        if (day !== undefined) {
          context.today = day;
        }
        if (functions !== undefined) {
          context.functions = functions;
        }
        if (evaluation !== undefined && evaluation.warn !== undefined) {
          context.warn = evaluation.warn;
        }
        if (evaluation !== undefined && evaluation.regexCache !== undefined) {
          context.regexCache = evaluation.regexCache;
        }
        return kernelEvaluateExpression(expression, context);
      }
    };
  }
  let fold = kernelFoldSubmittable(input);
  // A calculation reads the settled view: the answers the fold withheld (hidden and excluded, or
  // on pages a journey's path skips) are no input to it, as in the browser, which runs the same
  // loop (`kernelSettleWithheld`). A view that comes back to one already tried, or does not settle
  // within the bound, is `fold.unsettled`, here and in the browser alike.
  {
    const readBy = calculations.reads ?? (kernelRecord() as Record<string, true>);
    const settle = kernelSettleWithheld(
      answers,
      fold,
      function (key: string): boolean {
        return kernelDefinesKey(knownShapes, key, definedMemo, shapesMemo);
      },
      function (key: string): boolean {
        return kernelCalculationReadsKey(
          readBy,
          key,
          kernelOwn(idsByPath, key),
          kernelFoldCollectionOwner(input.collectionOwners, key)
        );
      },
      function (withheld: Record<string, true>): KernelFoldResult {
        const round = calculate(withheld);
        calculations = round.worked;
        foldValues = round.folded;
        input.values = foldValues;
        return kernelFoldSubmittable(input);
      },
      function (key: string): unknown {
        return kernelOwn(foldValues, key);
      }
    );
    fold = settle.fold;
    if (!settle.settled) {
      fold.converged = false;
    }
  }
  // A visibility this side cannot replay may be hiding the field in the browser: the server never
  // demands an answer the browser may have hidden. Edits `fold.required` (and each entry's, `fold.rowRequired`).
  const visibilitySkipped = kernelFoldRelaxUnreplayable(
    index.order,
    index.nodeById,
    index.parentOf,
    fold.required,
    today,
    evaluation !== undefined && evaluation.hostContext !== undefined,
    fold.rowRequired
  );
  const requiredByRule: string[] = [];
  for (const id of Object.keys(fold.required)) {
    const node = kernelOwn(index.nodeById, id);
    if (fold.required[id] === true && node !== undefined && kernelConfigurationOf(node).required !== true) {
      requiredByRule.push(id);
    }
  }
  // A field of a section whose rule held in some entry.
  if (fold.rowRequired !== undefined) {
    for (const entry of Object.keys(fold.rowRequired)) {
      const held = fold.rowRequired[entry] as Record<string, boolean>;
      for (const id of Object.keys(held)) {
        const node = kernelOwn(index.nodeById, id);
        if (
          held[id] === true &&
          node !== undefined &&
          kernelConfigurationOf(node).required !== true &&
          requiredByRule.indexOf(id) < 0
        ) {
          requiredByRule.push(id);
        }
      }
    }
  }
  // What the rules this side reads turned on: the clock, and the scopes the browser
  // never ran. A state rule counts where this side resolves it; a required rule where the fold
  // reads one (a component with an answer of its own; a `validWhen` inside a section only on a
  // cell whose answer has a key in the entry, read per entry); a calculation where
  // it is worked out here (a node holding data; inside a section, likewise only such a cell).
  const clockDependent: string[] = [];
  const serverRules: string[] = [];
  const rowFieldsOf = input.rowFields ?? (kernelRecord() as Record<string, { collection: string; suffix: string }>);
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !node.rules) {
      continue;
    }
    const inSection = node.collection !== undefined || kernelFoldInSection(id, index.nodeById, index.parentOf);
    let clock = false;
    let server = false;
    for (const key of [
      "visibleWhen",
      "enabledWhen",
      "readonlyWhen",
      "requiredWhen",
      "validWhen",
      "value",
      "minRows",
      "maxRows"
    ]) {
      const source = kernelOwn(node.rules as Record<string, unknown>, key);
      const expression = source ? kernelCompiledRule(source) : undefined;
      if (expression === undefined || !kernelRuleRunsOn(source, key, "server")) {
        continue;
      }
      // A grid's bound is read where the fold reads it: on a grid, never one reading `row.`.
      if ((key === "minRows" || key === "maxRows") && (node.type !== "dataGrid" || kernelTreeReadsRow(expression))) {
        continue;
      }
      if (
        (key === "requiredWhen" && !kernelFoldHoldsOwnAnswer(node)) ||
        (key === "validWhen" &&
          (!kernelFoldHoldsOwnAnswer(node) || (inSection && kernelOwn(rowFieldsOf, id) === undefined)))
      ) {
        continue;
      }
      if (key === "value" && (!kernelClaimsData(node) || (inSection && kernelOwn(rowFieldsOf, id) === undefined))) {
        continue;
      }
      if (kernelExprReadsClock(expression)) {
        clock = true;
      }
      const run = kernelRuleRun(source);
      if (
        (run === "server" || run === "server-secret") &&
        !kernelRuleSkipped(
          source,
          expression,
          key,
          "server",
          today,
          evaluation !== undefined && evaluation.hostContext !== undefined
        )
      ) {
        server = true;
      }
    }
    if (clock) {
      clockDependent.push(id);
    }
    if (server) {
      serverRules.push(id);
    }
  }
  for (const pageId of clockPages) {
    if (clockDependent.indexOf(pageId) < 0) {
      clockDependent.push(pageId);
    }
  }
  const result: KernelSubmissionFold = {
    ...fold,
    recalculated: calculations.recalculated,
    calculationsConverged: calculations.converged,
    requiredByRule,
    clientDerived: kernelClientDerived(ownership, fold, calculations.unreproduced, index, pathOf, idsByPath, {
      rowFields: input.rowFields as Record<string, { collection: string; suffix: string }>,
      collectionOwners: input.collectionOwners as Record<string, string>
    }),
    clockDependent,
    serverRules,
    visibilitySkipped
  };
  if (ownership !== undefined) {
    result.ownership = ownership;
  }
  if (calculations.cycle !== undefined) {
    result.calculationCycle = calculations.cycle;
  }
  return result;
}

/**
 * Whether an object entry of a journey page — a node the presentation owns, with everything
 * under it — has a usable shape: exactly what `validateJourneyShape`
 * (`core/schema/journey.ts`) finds nothing wrong with, so the browser drops a journey here
 * refused. Every node is a record with a non-empty string `type`. A reference
 * (`journey-field`) names its form component in `configuration.componentId` and holds no
 * children. Any other node has a non-empty string `id`; its `configuration` and `rules` are
 * absent or records; its `configuration.fills` is absent or a non-empty string; its `children`
 * are absent or a record of lists of nodes. A worked-out value (`journey-value`) names its
 * target in `configuration.to`, carries a rule source in `configuration.value` (a formula
 * string, a tree, or the object form: never evaluated here) and holds no children.
 *
 * The shape only. Whether an id clashes, a type is allowed or a target exists is for the
 * usability rules (`journeyOwnNodeUsable`, `journeyTargetUsable`), which ignore a node on both
 * sides rather than refuse the journey. Walked with a stack of its own, not recursion: a page
 * nested a thousand deep must not exhaust the sandbox's call stack.
 */
export function kernelIsPresentationNode(entry: unknown): boolean {
  function isRecord(candidate: unknown): candidate is Record<string, unknown> {
    return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
  }
  const stack: unknown[] = [entry];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!isRecord(node) || typeof node.type !== "string" || node.type === "") {
      return false;
    }
    const configuration = node.configuration;
    if (node.type === "journey-field") {
      if (
        !isRecord(configuration) ||
        typeof configuration.componentId !== "string" ||
        configuration.componentId === "" ||
        node.children !== undefined
      ) {
        return false;
      }
      continue;
    }
    if (typeof node.id !== "string" || node.id === "") {
      return false;
    }
    if (
      (configuration !== undefined && !isRecord(configuration)) ||
      (node.rules !== undefined && !isRecord(node.rules))
    ) {
      return false;
    }
    if (
      isRecord(configuration) &&
      configuration.fills !== undefined &&
      (typeof configuration.fills !== "string" || configuration.fills === "")
    ) {
      return false;
    }
    if (node.type === "journey-value") {
      if (!isRecord(configuration) || typeof configuration.to !== "string" || configuration.to === "") {
        return false;
      }
      // A formula, a tree, or the object form (`RuleSource`): the shape alone.
      const expression = configuration.value;
      const shaped =
        typeof expression === "string" ||
        (isRecord(expression) &&
          (typeof expression.kind === "string" ||
            typeof expression.formula === "string" ||
            (isRecord(expression.expression) && typeof expression.expression.kind === "string")));
      if (!shaped || node.children !== undefined) {
        return false;
      }
      continue;
    }
    const children = node.children;
    if (children === undefined) {
      continue;
    }
    if (!isRecord(children)) {
      return false;
    }
    for (const slot of Object.keys(children)) {
      const nodes = children[slot];
      if (!Array.isArray(nodes)) {
        return false;
      }
      for (const child of nodes) {
        stack.push(child);
      }
    }
  }
  return true;
}

/**
 * Whether `value` is usable as a journey: exactly the shape `validateJourneyShape`
 * (`core/schema/journey.ts`) accepts, which is what the browser's `readJourneys` keeps. A
 * host may build `context.journey` itself rather than read it from the definition, and a
 * journey the browser would drop must not run here either: a page whose `components` is not a
 * list of ids and nodes would otherwise be emptied and its required fields waved through, and a
 * page that carries a `when` of its own (pages have none) would walk a path its author did not
 * write. A page entry is a component id (a string) or a node the presentation owns
 * ({@link kernelIsPresentationNode}). {@link runKernel} reads it over the compiled copy, as the
 * browser's `readJourneys` does: a route `when` the compile could not read is gone from the copy
 * and reported as a formula problem, so this check never sees it, and `journey.invalid` is left
 * to the shapes the compile keeps as they are. Kernel-shaped: the literals are spelled inline.
 */
export function kernelIsJourney(value: unknown): value is Journey {
  function isRecord(entry: unknown): entry is Record<string, unknown> {
    return typeof entry === "object" && entry !== null && !Array.isArray(entry);
  }
  // A formula string, a tree, or the object form (`RuleSource`): the shape alone,
  // as `isExpressionLike` reads it; whether a formula parses is the compile step's to say.
  function isCondition(entry: unknown): boolean {
    if (typeof entry === "string") {
      return true;
    }
    if (!isRecord(entry)) {
      return false;
    }
    return (
      typeof entry.kind === "string" ||
      typeof entry.formula === "string" ||
      (isRecord(entry.expression) && typeof entry.expression.kind === "string")
    );
  }
  function validationHolds(entry: unknown, allowEnd: boolean): boolean {
    if (entry === undefined) {
      return true;
    }
    if (!isRecord(entry)) {
      return false;
    }
    if (entry.continue !== undefined && entry.continue !== "page" && entry.continue !== "defer") {
      return false;
    }
    if (entry.server !== undefined && typeof entry.server !== "boolean") {
      return false;
    }
    if (entry.onUnavailable !== undefined && entry.onUnavailable !== "block" && entry.onUnavailable !== "continue") {
      return false;
    }
    if (entry.end !== undefined && (!allowEnd || (entry.end !== "client" && entry.end !== "server"))) {
      return false;
    }
    return true;
  }
  // A page's `review` settings (read on any page, as `validateJourneyShape` reads them): row
  // wordings as text by component id, what a blank optional answer shows, and the Change links.
  function reviewHolds(entry: unknown): boolean {
    if (entry === undefined) {
      return true;
    }
    if (!isRecord(entry)) {
      return false;
    }
    const labels = entry.labels;
    if (labels !== undefined) {
      if (!isRecord(labels)) {
        return false;
      }
      for (const key of Object.keys(labels)) {
        if (typeof labels[key] !== "string") {
          return false;
        }
      }
    }
    if (entry.emptyOptional !== undefined && entry.emptyOptional !== "notProvided" && entry.emptyOptional !== "omit") {
      return false;
    }
    return entry.change === undefined || typeof entry.change === "boolean";
  }
  function pageHolds(page: unknown): boolean {
    if (!isRecord(page) || typeof page.id !== "string" || page.id === "") {
      return false;
    }
    if (page.kind !== undefined && page.kind !== "questions" && page.kind !== "exit" && page.kind !== "review") {
      return false;
    }
    if (!reviewHolds(page.review)) {
      return false;
    }
    if (page.components !== undefined) {
      if (!Array.isArray(page.components)) {
        return false;
      }
      for (const entry of page.components) {
        if (typeof entry !== "string" && !kernelIsPresentationNode(entry)) {
          return false;
        }
      }
    }
    // A page has no condition of its own (branching is a route on the page before it): one
    // that carries a `when` is refused, as `validateJourneyShape` refuses it.
    if (page.when !== undefined) {
      return false;
    }
    if (page.routes !== undefined) {
      if (!Array.isArray(page.routes)) {
        return false;
      }
      for (const route of page.routes) {
        if (!isRecord(route) || typeof route.to !== "string" || route.to === "") {
          return false;
        }
        if (route.when !== undefined && !isCondition(route.when)) {
          return false;
        }
      }
    }
    return validationHolds(page.validation, false);
  }

  if (!isRecord(value) || typeof value.id !== "string" || value.id === "" || !Array.isArray(value.pages)) {
    return false;
  }
  // Page ids are unique: two pages sharing one make page scoping ambiguous.
  const seenPageIds = Object.create(null) as Record<string, true>;
  for (const page of value.pages) {
    if (!pageHolds(page)) {
      return false;
    }
    const pageId = (page as Record<string, unknown>).id as string;
    if (seenPageIds[pageId] === true) {
      return false;
    }
    seenPageIds[pageId] = true;
  }
  if (
    value.offPathValues !== undefined &&
    value.offPathValues !== "retain" &&
    value.offPathValues !== "clear" &&
    value.offPathValues !== "exclude-from-submission"
  ) {
    return false;
  }
  if (value.progress !== undefined && value.progress !== "none" && value.progress !== "count") {
    return false;
  }
  return validationHolds(value.validation, true);
}

/**
 * Mirrors `FormRuntime`'s `errorPassesHiddenPolicy`: an error on a component the fold says is
 * not validated is dropped, and so is a required-coded one where requiredness does not apply.
 * Errors naming no component, or one the form does not have, pass.
 *
 * One kind of error on an unvalidated component passes: a field-constraints check on
 * the shape of an answer — `minLength`, `maxLength`, `pattern`, `maxFileSize`, `fileType`, and
 * a number or date that is not one (`number`, `date`), a text that is not a string
 * (`text`), a file answer that is no attachment (`file`) and an attachment whose size is
 * unusable or contradicts its bytes (`fileSize`, `file.sizeMismatch`) — when the answer is still
 * submitted (`submitValue`, and not cleared). Hiding a component relaxes "required", not the
 * format of an answer the submission carries.
 */
export function kernelErrorPassesFold(
  error: KernelValidationError,
  effective: Record<string, EffectiveNodeState>,
  rows?: Record<string, Record<string, EffectiveNodeState>>
): boolean {
  if (!error.componentId) {
    return true;
  }
  // An error at one entry's key is judged by the component's state in that entry, when the fold
  // read it per entry (`fold.rows`).
  const state = kernelFoldStateAt(effective, rows, typeof error.path === "string" ? error.path : "", error.componentId);
  if (state === undefined) {
    return true;
  }
  const code = typeof error.code === "string" ? error.code : "";
  if (!state.runValidation) {
    return (
      error.stage === "field-constraints" &&
      [
        "minLength",
        "maxLength",
        "pattern",
        "maxFileSize",
        "fileType",
        "number",
        "date",
        "text",
        "checkbox",
        "file",
        "fileSize",
        "file.sizeMismatch",
        "file.storage"
      ].indexOf(code) >= 0 &&
      state.submitValue &&
      !state.clearValue
    );
  }
  if ((code === "required" || code.endsWith(".required")) && !state.requiredApplies) {
    return false;
  }
  return true;
}

/** The fold and the journey shape, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_FOLD_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelClientDerived,
  kernelPageComponentIds,
  kernelJourneyClockPages,
  kernelFoldSubmission,
  kernelIsPresentationNode,
  kernelIsJourney,
  kernelErrorPassesFold
];
