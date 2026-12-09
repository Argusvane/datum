/**
 * The form's rules as the kernel evaluates them: the rule context every compiled rule reads
 * (the answers, the day, the host's values, the plugins' functions), the rules-driven semantic
 * state, `requiredWhen`, `validWhen` and a data grid's bound formulas, and the calculations
 * worked out again from what was sent, so a forged calculated answer steers nothing.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_RULE_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import type { ComponentNode } from "../../../core/schema/types.js";
import {
  kernelEvaluateExpression,
  kernelExprReadPaths,
  kernelExprReadsClock,
  kernelExprReadsHost,
  type RuleEvaluationContext
} from "../../../rules/evaluator/evaluator.js";
import {
  kernelRecord,
  kernelOwn,
  kernelCompiledRule,
  kernelRuleSkipped,
  kernelRekeyById,
  kernelJsonAnswers,
  kernelJsonValue,
  kernelFoldHoldsOwnAnswer,
  kernelFoldStateAt,
  kernelEntryKeyParts,
  kernelRowReadShape,
  type KernelFoldRow
} from "../../../core/state/submittable-fold.js";
import type { EffectiveNodeState, SemanticNodeState } from "../../../core/state/effective-state.js";
import { kernelBaseSemanticState } from "../../../core/state/semantic-state.js";
import type { Expression } from "../../../core/expressions/expression.js";
import {
  kernelCalculationInput,
  kernelCalculationSectionInputs,
  kernelFindCalculationCycle
} from "../../../rules/dependencies/calculation-cycle.js";
import {
  kernelCollectionPathOf,
  kernelClaimsData,
  kernelDefinesKey,
  kernelKnownKeyShapes,
  kernelTreeIndex,
  kernelValuePaths
} from "./data-scope.js";
import { kernelPreparedGet, type KernelPrepared } from "./prepared.js";
import { kernelRuleRunsOn, kernelTreeReadsRow } from "../../../core/expressions/compile.js";
import { kernelRowFields, kernelRowIndexes, kernelRowValues } from "./field-constraints.js";
import { kernelStableStringify } from "./serialization.js";
import type { KernelEvaluation } from "../portable-kernel.js";

/**
 * Names the rule about to be evaluated on the run's evaluation: `rules:<id>:<key>`.
 * A plugin function that throws while it runs is recorded against this name, so a refusal
 * under `formulaErrors: "fail"` can say which rule it was. No evaluation, no name.
 */
export function kernelMarkRule(evaluation: KernelEvaluation | undefined, componentId: string, key: string): void {
  if (evaluation !== undefined) {
    evaluation.where = "rules:" + componentId + ":" + key;
  }
}

/**
 * The rule context the browser's orchestrator builds for a node (`contextOver` +
 * `ruleContext`, runtime/browser/runtime-orchestrator.ts), over one view of the answers keyed
 * both ways: form values keyed by component id, the node's own answer at its value path, and
 * each ancestor's answer keyed by the ancestor's id, nearest first. The host context only when
 * the server supplied one (`evaluation.hostContext`); without it, no rule reading `host.` gets
 * this far. One builder for every rule the kernel evaluates —
 * {@link kernelResolveSemanticState} and {@link kernelRuleRequired} — so their readings cannot
 * drift. With `row` (the fold's per-entry reading of a node inside a repeating section), the
 * entry's answers under `row.`, its place for `rowIndex()` / `rowCount()`, and the node's own
 * answer at its key in that entry, as the browser's `ruleContext` reads the same row.
 */
export function kernelRuleContext(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation,
  row?: KernelFoldRow
): RuleEvaluationContext {
  const ancestorValues = kernelRecord() as Record<string, unknown>;
  let parent = kernelOwn(parentOf, node.id);
  while (parent !== undefined) {
    ancestorValues[parent] = kernelOwn(pathValues, kernelOwn(pathOf, parent) ?? parent);
    parent = kernelOwn(parentOf, parent);
  }
  let componentValue: unknown;
  if (row === undefined) {
    componentValue = kernelOwn(pathValues, kernelOwn(pathOf, node.id) ?? node.id);
  } else if (row.key !== undefined) {
    componentValue = kernelOwn(pathValues, row.key);
  }
  const context: RuleEvaluationContext = {
    values: idValues,
    componentValue,
    ancestorValues
  };
  if (row !== undefined) {
    context.rowValues = row.values;
    context.rowIndex = row.index;
    context.rowCount = row.count;
  }
  if (evaluation !== undefined && evaluation.today !== undefined) {
    context.today = evaluation.today;
  }
  if (evaluation !== undefined && evaluation.hostContext !== undefined) {
    context.hostContext = evaluation.hostContext;
  }
  if (evaluation !== undefined && evaluation.functions !== undefined) {
    context.functions = evaluation.functions;
  }
  if (evaluation !== undefined && evaluation.warn !== undefined) {
    context.warn = evaluation.warn;
  }
  if (evaluation !== undefined && evaluation.regexCache !== undefined) {
    context.regexCache = evaluation.regexCache;
  }
  return context;
}

/**
 * Mirrors `RulesSemanticStateResolver` (runtime/browser/runtime-orchestrator.ts): the node's
 * configuration flags, then its `visibleWhen` / `enabledWhen` / `readonlyWhen` over the same
 * rule context the browser builds ({@link kernelRuleContext}), for one entry of a section when
 * the fold hands a `row`.
 *
 * One difference, by necessity: a rule that reads a `host.` path is left unevaluated, and the
 * node keeps its configured state for that rule, unless the server supplied a host context of its
 * own (`evaluation.hostContext`), which the rule then reads. Without one the server cannot
 * reproduce such a rule; the journey diagnostics warn about it
 * (`rule.reads-host`). The same skip (`kernelRuleSkipped`) covers a rule scoped to the
 * browser (`run: "browser"`), which the author asked the server not to replay, and one reading
 * the clock when the context gave no day; a rule scoped to the server is applied here and
 * nowhere else.
 */
export function kernelResolveSemanticState(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation,
  row?: KernelFoldRow
): SemanticNodeState {
  const state = kernelBaseSemanticState(node);
  const rules = node.rules;
  if (!rules) {
    return state;
  }
  const today = evaluation !== undefined ? evaluation.today : undefined;
  const hostKnown = evaluation !== undefined && evaluation.hostContext !== undefined;
  const context = kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation, row);
  const visibleWhen = kernelCompiledRule(rules.visibleWhen);
  if (
    visibleWhen !== undefined &&
    !kernelRuleSkipped(rules.visibleWhen, visibleWhen, "visibleWhen", "server", today, hostKnown)
  ) {
    kernelMarkRule(evaluation, node.id, "visibleWhen");
    state.visible = kernelEvaluateExpression(visibleWhen, context) === true;
  }
  const enabledWhen = kernelCompiledRule(rules.enabledWhen);
  if (
    enabledWhen !== undefined &&
    !kernelRuleSkipped(rules.enabledWhen, enabledWhen, "enabledWhen", "server", today, hostKnown)
  ) {
    kernelMarkRule(evaluation, node.id, "enabledWhen");
    state.disabled = kernelEvaluateExpression(enabledWhen, context) !== true;
  }
  const readonlyWhen = kernelCompiledRule(rules.readonlyWhen);
  if (
    readonlyWhen !== undefined &&
    !kernelRuleSkipped(rules.readonlyWhen, readonlyWhen, "readonlyWhen", "server", today, hostKnown)
  ) {
    kernelMarkRule(evaluation, node.id, "readonlyWhen");
    state.readonly = kernelEvaluateExpression(readonlyWhen, context) === true;
  }
  return state;
}

/**
 * Whether a node's `rules.requiredWhen` holds over the settled view: the fold's
 * `ruleRequired`, over the same context as the browser's (`kernelRuleContext`). A rule that
 * reads `host.` is `false` here: the server has no host context, and requiredness is `required`
 * OR the rule, so a server that cannot evaluate the rule is never stricter than the browser
 * that can. The builder says so under the rule (the Rules tab's note), and so do the journey
 * diagnostics (`rule.reads-host`) for a form that has a journey — a form without one gets no
 * diagnostic for it. Called only where the fold reads the rule at all (`kernelFoldRequired`).
 * A rule scoped to the browser, or reading the clock with no day given, is `false` here for
 * the same reason (`kernelRuleSkipped`); a rule scoped to the server is enforced here alone,
 * the author's opt-out of that reading for one rule.
 */
export function kernelRuleRequired(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation,
  row?: KernelFoldRow
): boolean {
  // By truthiness, as every rule is read: a hand-written `rules: null` or `requiredWhen: null` is no rule.
  const source = node.rules ? node.rules.requiredWhen : undefined;
  const rule = source ? kernelCompiledRule(source) : undefined;
  if (
    rule === undefined ||
    kernelRuleSkipped(
      source,
      rule,
      "requiredWhen",
      "server",
      evaluation !== undefined ? evaluation.today : undefined,
      evaluation !== undefined && evaluation.hostContext !== undefined
    )
  ) {
    return false;
  }
  kernelMarkRule(evaluation, node.id, "requiredWhen");
  return (
    kernelEvaluateExpression(rule, kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation, row)) ===
    true
  );
}

/**
 * Whether a node's `rules.validWhen` holds over the settled view: the fold's
 * `ruleValid`, over the same context as the browser's (`kernelRuleContext`). Holds only for a
 * yes-or-no `true`: `false`, no answer, and a rule whose plugin function threw (it reads
 * `undefined`) do not, so the answer is refused, the fail-closed reading. A rule this side skips
 * (`kernelRuleSkipped`: scoped to the browser, reading `host.`, reading the clock with no day
 * given) holds here, a lenient reading: a server that cannot evaluate a check is never
 * stricter than the browser that can. A rule scoped to the server is enforced here alone.
 * With `row` (a cell of a repeating section, read once per entry), `row.`, `rowIndex()`,
 * `rowCount()` and `component` read that entry, as the browser reads the same row.
 */
export function kernelRuleValid(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation,
  row?: KernelFoldRow
): boolean {
  const source = node.rules ? node.rules.validWhen : undefined;
  const rule = source ? kernelCompiledRule(source) : undefined;
  if (
    rule === undefined ||
    kernelRuleSkipped(
      source,
      rule,
      "validWhen",
      "server",
      evaluation !== undefined ? evaluation.today : undefined,
      evaluation !== undefined && evaluation.hostContext !== undefined
    )
  ) {
    return true;
  }
  kernelMarkRule(evaluation, node.id, "validWhen");
  return (
    kernelEvaluateExpression(rule, kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation, row)) ===
    true
  );
}

/**
 * What a data grid's `rules.minRows` or `rules.maxRows` (`key`) comes to over the settled view:
 * the fold's `ruleRowBound`, evaluated form-scoped over the same context as every
 * rule of the node ({@link kernelRuleContext}). `undefined`, so the fixed bound stands, for a
 * rule this side skips ({@link kernelRuleSkipped}: scoped to the browser, reading `host.`,
 * reading the clock with no day given) and for one whose plugin function threw; a rule scoped
 * to the server is applied here alone. The fold never asks for a rule reading `row.`.
 */
export function kernelRuleRowBound(
  node: ComponentNode,
  key: "minRows" | "maxRows",
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation
): unknown {
  const source = node.rules ? node.rules[key] : undefined;
  const rule = source ? kernelCompiledRule(source) : undefined;
  if (
    rule === undefined ||
    kernelRuleSkipped(
      source,
      rule,
      key,
      "server",
      evaluation !== undefined ? evaluation.today : undefined,
      evaluation !== undefined && evaluation.hostContext !== undefined
    )
  ) {
    return undefined;
  }
  kernelMarkRule(evaluation, node.id, key);
  return kernelEvaluateExpression(rule, kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation));
}

/**
 * Mirrors the collection owners the browser orchestrator builds: collection path -> the
 * repeating section whose entries live there (`collectionPathOf`; a data grid is one),
 * first in document order. What the fold judges a key no component owns by
 * (`KernelFoldInput.collectionOwners`): an entry's keys follow their section, so a
 * hidden-and-excluded or off-path one no longer submits them, and they steer no rule.
 */
export function kernelCollectionOwners(index: {
  order: string[];
  nodeById: Record<string, ComponentNode>;
}): Record<string, string> {
  const owners = kernelRecord() as Record<string, string>;
  for (let position = 1; position < index.order.length; position += 1) {
    const id = index.order[position] as string;
    const node = kernelOwn(index.nodeById, id);
    const collectionPath = node !== undefined ? kernelCollectionPathOf(node) : undefined;
    if (collectionPath !== undefined && kernelOwn(owners, collectionPath) === undefined) {
      owners[collectionPath] = id;
    }
  }
  return owners;
}

/**
 * Records what one calculation reads, as the names a withheld answer's key is asked against
 * ({@link kernelCalculationReadsKey}): each path as written; the component it names by id
 * (`kernelCalculationInput`: for a read of a section's entries, the section); and, for a
 * calculation of a section's entries (`collection` that section's path), each `row.` read as its
 * row shape (`row.qty` -> `items[].qty`), and the section's rows as a whole (`items[]`). The one record of a calculation's reads: the
 * server's recompute and the browser's settle loop both fill theirs through this.
 */
export function kernelRecordCalculationReads(
  reads: Record<string, true>,
  expression: Expression,
  collection: string | undefined
): void {
  for (const read of kernelExprReadPaths(expression)) {
    reads[read] = true;
    const input = kernelCalculationInput(read);
    if (input !== "") {
      reads[input] = true;
    }
    if (collection !== undefined) {
      const shape = kernelRowReadShape(collection, read);
      if (shape !== undefined) {
        reads[shape] = true;
      }
    }
  }
  // A calculation of a section's entries is worked out for the rows that are entries, and which
  // rows are turns on every answer in them: it reads the section's rows as a whole, whatever its
  // formula names. So a row left with no answer once its hidden ones are withheld is no entry,
  // and nothing is worked out for it.
  if (collection !== undefined) {
    reads[collection + "[]"] = true;
  }
}

/**
 * Whether a calculation reads the answer at `key`, by the record {@link kernelRecordCalculationReads}
 * fills: the key itself; a component that owns it (`owners`, the ids at that path); the section
 * whose entry it belongs to (`section`: a calculation that names a section reads every entry's
 * answers); or, for an entry's answer, its row shape (a `row.` read in its own entry) or its
 * section's rows as a whole (a calculation of the entries that reads `row`, `rowIndex()` or
 * `rowCount()`).
 */
export function kernelCalculationReadsKey(
  reads: Record<string, true>,
  key: string,
  owners: readonly string[] | undefined,
  section: string | undefined
): boolean {
  if (kernelOwn(reads, key) === true || (section !== undefined && kernelOwn(reads, section) === true)) {
    return true;
  }
  if (owners !== undefined) {
    for (const id of owners) {
      if (kernelOwn(reads, id) === true) {
        return true;
      }
    }
  }
  const parts = section !== undefined ? kernelEntryKeyParts(key) : undefined;
  return (
    parts !== undefined &&
    (kernelOwn(reads, parts.collection + "[]." + parts.rest) === true ||
      kernelOwn(reads, parts.collection + "[]") === true)
  );
}

/**
 * The calculations (`rules.value`) worked out again from what was submitted, before the fold
 * reads them: the browser's `RuntimeOrchestrator.runValueRules`, defaults aside. A
 * calculated answer is not one the person gave. Taken as sent, a forged one could hide a
 * required field or skip a page (`age` sent as 40 beside a `birth_year` of 2015). So each
 * calculation is evaluated in document order over the answers as they stand, to a bounded
 * fixpoint, and its result laid over the submitted one: the fold, the conditions, the checks
 * and the returned values all read the server's own result.
 *
 * A calculation is always worked out here, never taken as sent: its inputs are the answers it
 * is handed, which {@link kernelFoldSubmission} trims to those submitted and judged (an answer
 * hidden and excluded, or on a page the path skips, is no input: it counts as empty, as it does
 * in the browser, whose calculations read the same submittable view). A read that comes back
 * `undefined` is the empty operand whatever the reason it is empty — never a reason to trust the
 * sent value (arithmetic over a missing operand or by zero is `undefined`, never `NaN`, so
 * `coalesce(credit, 0)` is reproduced over a `credit` left out). It keeps its submitted value
 * only where the server cannot replay the rule at all: it reads `host.` and the server
 * supplied no host context (with one, it is worked out against it, a key the context lacks
 * reading as no answer); or its `run` is `browser` — the author asked the server not to replay
 * it; or it reads the clock and the context gave no day (`kernelRuleSkipped`).
 *
 * A calculation on a node that holds no data (a button, static HTML, a plain group) is not
 * worked out at all: such a node defines no key ({@link kernelKnownKeyShapes}), so
 * there is nowhere in the returned values for its result.
 *
 * Defaults (`rules.defaultValue`) are the person's starting answers and are not recomputed, but
 * the loop check follows them as the browser's does ({@link kernelCalculationLoop}): a default
 * that feeds itself, directly or through other rules, is a cycle the run is refused for. A
 * result that serializes as the submitted value does leaves the submitted one in place, so an
 * honest submission comes back exactly as it was sent. Every read is as the envelope carries it
 * (`kernelJsonValue`): a calculation that came to no answer is no key, and reads as `undefined`
 * in the next, here and in the browser alike (a `null` sent for it, JSON's spelling of `NaN`, is
 * worked out again to no key). `recalculated` lists the
 * value paths whose answer changed, in document order; the records are prototype-free.
 *
 * `unreproduced` lists the value paths of the calculations kept as sent while a value
 * was there — one this side cannot replay (`kernelRuleSkipped`) — in document order: answers worked out in the browser that this side took on trust
 * ({@link kernelClientDerived}). A kept `null` (JSON's spelling of a calculation that came to
 * nothing) is no value.
 *
 * A calculation on a field of a repeating section is worked out entry by entry:
 * for each entry the values carry (`items[0].sku`, {@link kernelRowIndexes}) its
 * rule is evaluated with `row.` reading that entry's answers (keyed as the entry keys them,
 * `address.city` under a container), `rowIndex()` the entry's 1-based position among those
 * submitted and `rowCount()` how many there are, and its result laid over the entry's own key,
 * so a forged `items[0].total` is replaced, a cell the entry lacks read as empty. A result in
 * `recalculated`, an entry's calculation taken on trust (it reads `host.` with no host context,
 * or runs in the browser) in `unreproduced`, both by the entry's key. The entries are
 * read from the values as they came, so an entry a calculation alone would create does not
 * exist: an entry is one the person submitted a field of.
 *
 * A calculation that names a section (`sum(pluck(items, "total"))`) reads its entries as one list
 * (`kernelSectionEntries`, as the browser does), each entry's results as this side worked them
 * out, and is worked out again like any other. It runs after the calculations of the section's
 * entries, and a cycle through them is named as one. A section with no entry is an empty list.
 * A dotted read into a section (`sum(items.total)`) names no answer and reads as empty.
 */
export function kernelRecomputeCalculations(
  root: ComponentNode,
  values: Record<string, unknown>,
  index: { order: string[]; nodeById: Record<string, ComponentNode>; parentOf: Record<string, string> },
  pathOf: Record<string, string>,
  idsByPath: Record<string, string[]>,
  evaluation?: KernelEvaluation,
  prepared?: KernelPrepared
): {
  values: Record<string, unknown>;
  recalculated: string[];
  unreproduced: string[];
  converged: boolean;
  cycle?: string[];
  /** Every path a worked-out calculation reads; absent when there is none. */
  reads?: Record<string, true>;
  /** The value paths this side worked out (a calculation whose reads were all answered); absent when there is none. */
  workedOut?: Record<string, true>;
} {
  const today = evaluation !== undefined ? evaluation.today : undefined;
  // A host context the server supplied: a calculation reading `host.` is worked out against it,
  // and a `host.` read it does not hold is answered (no answer), never a maybe-withheld one.
  const hostContext = evaluation !== undefined ? evaluation.hostContext : undefined;
  const hostKnown = hostContext !== undefined;
  const unparsed = evaluation !== undefined ? evaluation.unparsedCalculations : undefined;
  const calculated: ComponentNode[] = [];
  /** The ids the loop check follows outside a section's entries: a read of one by its id reads its rules. */
  const calculatedById = kernelRecord() as Record<string, true>;
  /** Each calculation's tree, by component id: a compiled rule, read once. */
  const expressions = kernelRecord() as Record<string, Expression>;
  /** Every calculation, in document order: `calculated`, and those this side skips. */
  const kept: ComponentNode[] = [];
  /** The fields of a repeating section among `kept` and `looped`: where their entries keep them. */
  const rowOf = kernelRecord() as Record<string, { collection: string; suffix: string }>;
  const rowCollections = kernelRecord() as Record<string, true>;
  const rowFields = kernelPreparedGet(prepared, root, "rowFields", () => kernelRowFields(root));
  // Collection path -> section id: the rules read each section's entries as a list under its id.
  const owners = kernelPreparedGet(prepared, root, "collectionOwners", () => kernelCollectionOwners(index));
  /** Section id -> the fields of its entries the loop check follows: what a read of the section reads. */
  const members = kernelRecord() as Record<string, string[]>;
  /** Each field of a section's entries the loop check follows, by its row shape (`items[].total`): what a `row.` read of a cell in the same row names. */
  const rowCalculations = kernelRecord() as Record<string, string>;
  /**
   * The components the loop check follows, in document order: each calculation this side works
   * out (`calculated`), and each `rules.defaultValue` the browser seeds. A default is never
   * worked out here, but the browser's check follows it when it opens the form (a starting answer
   * that feeds itself is a loop), so a form it will not open is refused here too.
   */
  const looped: string[] = [];
  /** The rules of each of `looped` the check follows, by component id: its calculation, its default, or both. */
  const loopRules = kernelRecord() as Record<string, Expression[]>;
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !kernelClaimsData(node)) {
      continue;
    }
    const hasRule = !!node.rules && !!node.rules.value;
    const seedSource: unknown = node.rules ? node.rules.defaultValue : undefined;
    const seed = seedSource ? kernelCompiledRule(seedSource) : undefined;
    const seeded = seed !== undefined && kernelRuleRunsOn(seedSource, "defaultValue", "browser");
    const worked = hasRule || (unparsed !== undefined && unparsed.indexOf(id) >= 0);
    if (!worked && !seeded) {
      continue;
    }
    const expression = hasRule ? kernelCompiledRule((node.rules as { value: unknown }).value) : undefined;
    let inCollection = node.collection !== undefined;
    let parent = kernelOwn(index.parentOf, id);
    while (!inCollection && parent !== undefined) {
      const ancestor = kernelOwn(index.nodeById, parent);
      inCollection = ancestor !== undefined && ancestor.collection !== undefined;
      parent = kernelOwn(index.parentOf, parent);
    }
    const rowField = inCollection ? kernelOwn(rowFields, id) : undefined;
    if (inCollection && rowField === undefined) {
      continue;
    }
    if (rowField !== undefined) {
      rowOf[id] = rowField;
    }
    const followed: Expression[] = [];
    if (worked) {
      kept.push(node);
      if (rowField !== undefined) {
        rowCollections[rowField.collection] = true;
      }
      // A rule that does not parse is never worked out: the sent value stays and is
      // listed in `unreproduced`, a value taken on trust.
      if (expression !== undefined) {
        expressions[id] = expression;
        if (
          !kernelRuleSkipped((node.rules as { value: unknown }).value, expression, "value", "server", today, hostKnown)
        ) {
          calculated.push(node);
          followed.push(expression);
        }
      }
    }
    if (seeded) {
      followed.push(seed);
    }
    if (followed.length === 0) {
      continue;
    }
    looped.push(id);
    loopRules[id] = followed;
    if (rowField !== undefined) {
      const shape = rowField.collection + "[]" + rowField.suffix;
      if (kernelOwn(rowCalculations, shape) === undefined) {
        rowCalculations[shape] = id;
      }
      const section = kernelOwn(owners, rowField.collection);
      if (section !== undefined) {
        const list = kernelOwn(members, section) ?? [];
        list.push(id);
        members[section] = list;
      }
    } else {
      calculatedById[id] = true;
    }
  }
  /** Section id -> its collection path: where the column a read names keeps its cells. */
  const collections = kernelRecord() as Record<string, string>;
  for (const collection of Object.keys(owners)) {
    collections[owners[collection] as string] = collection;
  }
  if (kept.length === 0) {
    // Nothing to work out; a loop among the defaults alone is refused all the same.
    const loop =
      looped.length > 0
        ? kernelCalculationLoop(looped, loopRules, calculatedById, rowOf, rowCalculations, members, collections, false)
        : undefined;
    return loop !== undefined
      ? { values, recalculated: [], unreproduced: [], converged: false, cycle: loop }
      : { values, recalculated: [], unreproduced: [], converged: true };
  }
  /** Every path a worked-out calculation reads: what {@link kernelFoldSubmission} asks before it settles the view again. */
  const reads = kernelRecord() as Record<string, true>;
  for (const id of Object.keys(expressions)) {
    const rowField = kernelOwn(rowOf, id);
    kernelRecordCalculationReads(
      reads,
      expressions[id] as Expression,
      rowField !== undefined ? rowField.collection : undefined
    );
  }
  // Calculations run sources first, as the browser orders them (post-order over what each reads,
  // document order breaking ties, a cycle keeping the order it was entered), so a chain declared
  // sources-last settles in two passes, not one per link. The walk is iterative: a long chain
  // costs no call-stack depth.
  {
    const slot = kernelRecord() as Record<string, number>;
    for (let at = 0; at < calculated.length; at += 1) {
      slot[(calculated[at] as ComponentNode).id] = at;
    }
    const sourcesOf = (at: number): number[] => {
      const found: number[] = [];
      const node = calculated[at] as ComponentNode;
      for (const read of kernelExprReadPaths(expressions[node.id] as Expression)) {
        const input = kernelCalculationInput(read);
        // A read of a section reads every calculation of its entries.
        const inputs = input !== "" ? [input].concat(kernelOwn(members, input) ?? []) : [];
        for (const one of inputs) {
          const place = kernelOwn(slot, one);
          if (place !== undefined && place !== at && found.indexOf(place) < 0) {
            found.push(place);
          }
        }
      }
      return found.sort((x: number, y: number) => x - y);
    };
    const finished: boolean[] = [];
    const sequence: ComponentNode[] = [];
    for (let start = 0; start < calculated.length; start += 1) {
      if (finished[start] === true) {
        continue;
      }
      finished[start] = true;
      const stack: Array<{ at: number; sources: number[]; next: number }> = [
        { at: start, sources: sourcesOf(start), next: 0 }
      ];
      for (let top = stack[stack.length - 1]; top !== undefined; top = stack[stack.length - 1]) {
        const source = top.sources[top.next];
        if (source !== undefined) {
          top.next += 1;
          if (finished[source] !== true) {
            finished[source] = true;
            stack.push({ at: source, sources: sourcesOf(source), next: 0 });
          }
        } else {
          sequence.push(calculated[top.at] as ComponentNode);
          stack.pop();
        }
      }
    }
    calculated.length = 0;
    for (const ordered of sequence) {
      calculated.push(ordered);
    }
  }

  /** The entries each section holds, from the values as they came; and each entry's 1-based position among them. */
  const entries = kernelRowIndexes(values, rowCollections);
  const positions = kernelRecord() as Record<string, Record<string, number>>;
  for (const name of Object.keys(entries)) {
    const place = kernelRecord() as Record<string, number>;
    const list = entries[name] as number[];
    for (let at = 0; at < list.length; at += 1) {
      place[String(list[at])] = at + 1;
    }
    positions[name] = place;
  }

  const working = kernelRecord() as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    working[key] = values[key];
  }
  let converged = calculated.length === 0;
  /** The calculations that changed in the last pass: what is named when no static cycle is. */
  let lastChanged: string[] = [];
  const hasRows = Object.keys(rowCollections).length > 0;
  // The browser's bound: a pass per calculation, and one to see nothing change.
  for (let pass = 0; pass <= calculated.length + 1 && !converged; pass += 1) {
    let changed = false;
    lastChanged = [];
    // Rules read values by component id, as of the start of the pass; a node's own answer and
    // its ancestors' as they stand — the browser's contexts. Each as the envelope carries it:
    // a calculation reading another that came to nothing reads undefined, as the
    // browser's does.
    // A write is read by the calculations after it in the same pass (they run sources first), so
    // both are rebuilt, once, before the next evaluation after a write.
    let idValues = kernelRekeyById(kernelJsonAnswers(working), idsByPath, owners);
    // Each entry's answers keyed as the entry keys them, as of the start of the pass too.
    let rowValues = hasRows ? kernelRowValues(working, rowCollections) : undefined;
    let stale = false;
    for (const node of calculated) {
      if (stale) {
        idValues = kernelRekeyById(kernelJsonAnswers(working), idsByPath, owners);
        rowValues = hasRows ? kernelRowValues(working, rowCollections) : undefined;
        stale = false;
      }
      const expression = expressions[node.id] as Expression;
      const rowField = kernelOwn(rowOf, node.id);
      const at = rowField !== undefined ? (kernelOwn(entries, rowField.collection) ?? []) : [-1];
      for (const entry of at) {
        const path =
          rowField !== undefined
            ? rowField.collection + "[" + entry + "]" + rowField.suffix
            : (kernelOwn(pathOf, node.id) ?? node.id);
        const ancestorValues = kernelRecord() as Record<string, unknown>;
        let parent = kernelOwn(index.parentOf, node.id);
        while (parent !== undefined) {
          ancestorValues[parent] = kernelJsonValue(kernelOwn(working, kernelOwn(pathOf, parent) ?? parent));
          parent = kernelOwn(index.parentOf, parent);
        }
        const context: RuleEvaluationContext = {
          values: idValues,
          componentValue: kernelJsonValue(kernelOwn(working, path)),
          ancestorValues
        };
        if (rowField !== undefined) {
          const byEntry = rowValues !== undefined ? kernelOwn(rowValues, rowField.collection) : undefined;
          const own = byEntry !== undefined ? kernelOwn(byEntry, String(entry)) : undefined;
          context.rowValues = own ?? (kernelRecord() as Record<string, unknown>);
          context.rowIndex = (kernelOwn(positions, rowField.collection) as Record<string, number>)[
            String(entry)
          ] as number;
          context.rowCount = (kernelOwn(entries, rowField.collection) as number[]).length;
        }
        if (today !== undefined) {
          context.today = today;
        }
        if (hostContext !== undefined) {
          context.hostContext = hostContext;
        }
        if (evaluation !== undefined && evaluation.functions !== undefined) {
          context.functions = evaluation.functions;
        }
        if (evaluation !== undefined && evaluation.warn !== undefined) {
          context.warn = evaluation.warn;
        }
        if (evaluation !== undefined && evaluation.regexCache !== undefined) {
          context.regexCache = evaluation.regexCache;
        }
        kernelMarkRule(evaluation, node.id, "value");
        const next = kernelEvaluateExpression(expression, context);
        if (kernelStableStringify(next) === kernelStableStringify(kernelOwn(working, path))) {
          continue;
        }
        working[path] = next;
        changed = true;
        lastChanged.push(node.id);
        stale = true;
      }
    }
    converged = !changed;
  }
  // Calculations that never settle are refused by the run, naming what feeds what: the static
  // cycle among them (the check the browser makes before it opens the form), else the ones still
  // moving on the last pass (a guarded self-reference the static check also names, or a
  // calculation that flips with its own result).
  let cycle: string[] | undefined;
  // A cycle among the calculations and defaults as they name one another (of a section's
  // entries, the column a read names, or every column where which one cannot be known): the
  // browser refuses to open such a form, so no browser sent this. Refused whether or not the
  // recompute settled: one seeded with the sent values settles on whichever result was sent.
  if (converged) {
    cycle = kernelCalculationLoop(
      looped,
      loopRules,
      calculatedById,
      rowOf,
      rowCalculations,
      members,
      collections,
      false
    );
    if (cycle !== undefined) {
      converged = false;
    }
  }
  if (!converged && cycle === undefined) {
    // A read of a section reads the calculations of its entries: `total` summing a column that
    // reads `total` back is a cycle.
    cycle = kernelCalculationLoop(
      looped,
      loopRules,
      calculatedById,
      rowOf,
      rowCalculations,
      members,
      collections,
      true
    );
    if (cycle === undefined) {
      cycle = lastChanged.filter((id: string, at: number) => lastChanged.indexOf(id) === at);
    }
  }

  const recalculated: string[] = [];
  const unreproduced: string[] = [];
  const recalculatedSeen = kernelRecord() as Record<string, true>;
  const unreproducedSeen = kernelRecord() as Record<string, true>;
  const workedOut = kernelRecord() as Record<string, true>;
  for (const node of calculated) {
    const rowField = kernelOwn(rowOf, node.id);
    const at = rowField !== undefined ? (kernelOwn(entries, rowField.collection) ?? []) : [-1];
    for (const entry of at) {
      const path =
        rowField !== undefined
          ? rowField.collection + "[" + entry + "]" + rowField.suffix
          : (kernelOwn(pathOf, node.id) ?? node.id);
      workedOut[path] = true;
      if (
        kernelOwn(recalculatedSeen, path) !== true &&
        kernelStableStringify(kernelOwn(working, path)) !== kernelStableStringify(kernelOwn(values, path))
      ) {
        recalculatedSeen[path] = true;
        recalculated.push(path);
      }
    }
  }
  for (const node of kept) {
    const rowField = kernelOwn(rowOf, node.id);
    const at = rowField !== undefined ? (kernelOwn(entries, rowField.collection) ?? []) : [-1];
    const expression = kernelOwn(expressions, node.id);
    const skipped =
      expression === undefined ||
      kernelRuleSkipped((node.rules as { value: unknown }).value, expression, "value", "server", today, hostKnown);
    for (const entry of at) {
      const path =
        rowField !== undefined
          ? rowField.collection + "[" + entry + "]" + rowField.suffix
          : (kernelOwn(pathOf, node.id) ?? node.id);
      const value = kernelOwn(working, path);
      if (value === undefined || value === null || kernelOwn(unreproducedSeen, path) === true) {
        continue;
      }
      if (skipped) {
        unreproducedSeen[path] = true;
        unreproduced.push(path);
      }
    }
  }
  const outcome: {
    values: Record<string, unknown>;
    recalculated: string[];
    unreproduced: string[];
    converged: boolean;
    cycle?: string[];
    reads: Record<string, true>;
    workedOut: Record<string, true>;
  } = {
    values: working,
    recalculated,
    unreproduced,
    converged,
    reads,
    workedOut
  };
  if (cycle !== undefined) {
    outcome.cycle = cycle;
  }
  return outcome;
}

/**
 * The loop check of {@link kernelRecomputeCalculations}: a cycle among the rules the browser's
 * check follows when it opens a form (`calculationGraph`), as an ordered id list that ends where
 * it began (`a`, `b`, `a`), or `undefined`. `ids` are the components followed, in document order,
 * and `rules` each one's trees by id (its calculation, its `defaultValue`, or both). For each read
 * of a rule: an id in `named` (a component of `ids` outside a section's entries) is read; on a
 * cell of a section's entries (`rowOf`), a `row.` read reads the cell of its own row it names
 * (`cellByShape`, row shape -> cell id); with `throughSections`, a read of a section reads every
 * cell of its entries (`cellsOf`, section id -> cell ids), as a recompute that did not settle is
 * named. Without it, of a section only what the rule reads of it counts
 * (`kernelCalculationSectionInputs`, `collections` section id -> collection path): the column it
 * names, or every column where a function handed the rows or an entry, a worked-out `pluck` key or
 * an answer that is the rows leaves that unknown.
 */
export function kernelCalculationLoop(
  ids: string[],
  rules: Record<string, Expression[]>,
  named: Record<string, true>,
  rowOf: Record<string, { collection: string; suffix: string }>,
  cellByShape: Record<string, string>,
  cellsOf: Record<string, string[]>,
  collections: Record<string, string>,
  throughSections: boolean
): string[] | undefined {
  const inputs: string[][] = [];
  for (const id of ids) {
    const reads: string[] = [];
    const inRow = kernelOwn(rowOf, id);
    for (const expression of kernelOwn(rules, id) ?? []) {
      for (const read of kernelExprReadPaths(expression)) {
        const input = kernelCalculationInput(read);
        if (input !== "" && kernelOwn(named, input) === true) {
          reads.push(input);
        }
        const shape = inRow !== undefined ? kernelRowReadShape(inRow.collection, read) : undefined;
        const cell = shape !== undefined ? kernelOwn(cellByShape, shape) : undefined;
        if (cell !== undefined) {
          reads.push(cell);
        }
        if (throughSections && input !== "") {
          for (const member of kernelOwn(cellsOf, input) ?? []) {
            reads.push(member);
          }
        }
      }
      if (!throughSections) {
        for (const member of kernelCalculationSectionInputs(expression, collections, cellByShape, cellsOf)) {
          reads.push(member);
        }
      }
    }
    inputs.push(reads);
  }
  return kernelFindCalculationCycle(ids, inputs);
}

/**
 * The answers sent for locked components that are not the answers the form holds there: a
 * component the settled fold reads as disabled or read-only (`configuration.disabled` /
 * `readonly`, `rules.enabledWhen` / `readonlyWhen`, or an ancestor's) whose answer is submitted
 * (not hidden with `hiddenValueBehavior: "clear"`, which submits none), that holds an answer of
 * its own, is no calculation (those are worked out again) and has a `rules.defaultValue`. A field
 * of a repeating section's entries is held entry by entry: each entry the values carry
 * (`kernelRowIndexes`) that the entry's own state (`rows`, the fold's per-entry states, else the
 * field's state) locks and submits holds its own copy of the default at its own key
 * (`items[0].unit`), unless the default itself reads the entry (`row.`, `rowIndex()`). The person cannot change such an answer, so
 * the browser submits the default it seeded, and anything else was not typed into the form.
 *
 * Only a default that reads neither an answer nor the clock is held to here: a literal, or one
 * reading `host.` (with the server's host context). The browser seeds a default when the field
 * has no answer and puts a fixed one back whenever a rule locks the field, so a default worked
 * out from other answers may honestly differ from what it would come to over the final answers,
 * and one reading the day (`today()`, `age()`) may honestly differ from what it comes to on the
 * day the server judges (a draft resumed the next day). A locked component with no default, or
 * one the browser alone can work out, is not checked: its answer is the host's to vouch for (a
 * host that prefills a locked field can lock it to `host.` instead, which is checked).
 *
 * Each entry is the component, its value path and the answer the form holds there (`undefined`
 * for none), in document order. Compared as the envelope carries both (`kernelJsonValue`, stable
 * JSON), so `100` and `100.0` agree and `null` is no answer. `server` says the lock may be one
 * the server alone decides ({@link kernelLockDecidedByServer}): the browser may have left the
 * field editable, so the answer was changed honestly, and the refusal says so
 * (`field.lockedByServer` rather than `field.locked`).
 */
export function kernelLockedAnswers(
  root: ComponentNode,
  values: Record<string, unknown>,
  effective: Record<string, EffectiveNodeState>,
  evaluation?: KernelEvaluation,
  prepared?: KernelPrepared,
  rows?: Record<string, Record<string, EffectiveNodeState>>
): Array<{ componentId: string; path: string; expected: unknown; server: boolean }> {
  const found: Array<{ componentId: string; path: string; expected: unknown; server: boolean }> = [];
  const index = kernelPreparedGet(prepared, root, "tree", () => kernelTreeIndex(root));
  const pathOf = kernelPreparedGet(prepared, root, "pathOf", () => kernelValuePaths(root));
  const hostKnown = evaluation !== undefined && evaluation.hostContext !== undefined;
  const rowFields = kernelPreparedGet(prepared, root, "rowFields", () => kernelRowFields(root));
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !node.rules || node.rules.value || !kernelFoldHoldsOwnAnswer(node)) {
      continue;
    }
    const source: unknown = node.rules.defaultValue;
    const expression = source ? kernelCompiledRule(source) : undefined;
    if (expression === undefined) {
      continue;
    }
    if ((!hostKnown && kernelExprReadsHost(expression)) || kernelExprReadsClock(expression)) {
      continue;
    }
    let readsAnswer = false;
    for (const read of kernelExprReadPaths(expression)) {
      if (read.indexOf("host.") !== 0) {
        readsAnswer = true;
      }
    }
    if (readsAnswer) {
      continue;
    }
    let inSection = node.collection !== undefined;
    let parent = kernelOwn(index.parentOf, id);
    while (!inSection && parent !== undefined) {
      const ancestor = kernelOwn(index.nodeById, parent);
      inSection = ancestor !== undefined && ancestor.collection !== undefined;
      parent = kernelOwn(index.parentOf, parent);
    }
    // A field of a repeating section's entries is held entry by entry, at each entry's key, by
    // that entry's state; one nested deeper (a bracketed path), or whose default reads the
    // entry, is not held at all.
    const rowField = inSection ? kernelOwn(rowFields, id) : undefined;
    if (inSection && (rowField === undefined || kernelTreeReadsRow(expression))) {
      continue;
    }
    let paths: string[];
    if (rowField !== undefined) {
      const collections = kernelRecord() as Record<string, true>;
      collections[rowField.collection] = true;
      paths = (kernelOwn(kernelRowIndexes(values, collections), rowField.collection) ?? []).map(function (
        entry: number
      ): string {
        return rowField.collection + "[" + entry + "]" + rowField.suffix;
      });
    } else {
      paths = [kernelOwn(pathOf, id) ?? id];
    }
    let held: unknown;
    let worked = false;
    for (const path of paths) {
      const state = kernelFoldStateAt(effective, rows, path, id);
      // A field hidden with `hiddenValueBehavior: "clear"` submits no answer, whatever its lock:
      // the browser clears it, so there is nothing to hold.
      if (state === undefined || !state.submitValue || state.clearValue || (!state.disabled && !state.readonly)) {
        continue;
      }
      if (!worked) {
        worked = true;
        kernelMarkRule(evaluation, id, "defaultValue");
        const context = kernelRuleContext(
          node,
          kernelRecord() as Record<string, unknown>,
          kernelRecord() as Record<string, unknown>,
          pathOf,
          index.parentOf,
          evaluation
        );
        const expected = kernelJsonValue(kernelEvaluateExpression(expression, context));
        held = expected === null ? undefined : expected;
      }
      const sent = kernelJsonValue(kernelOwn(values, path));
      const given = sent === null ? undefined : sent;
      if (kernelStableStringify(given) !== kernelStableStringify(held)) {
        found.push({ componentId: id, path, expected: held, server: false });
      }
    }
  }
  // Whose lock it is, read only for a refused answer: once per component, over a map from each
  // value path to the first component at it, built the first time it is needed.
  let byPath: Record<string, string> | undefined;
  const decided = kernelRecord() as Record<string, boolean>;
  for (const entry of found) {
    let server = kernelOwn(decided, entry.componentId);
    if (server === undefined) {
      if (byPath === undefined) {
        byPath = kernelRecord() as Record<string, string>;
        for (const other of index.order) {
          const at = kernelOwn(pathOf, other) ?? other;
          if (kernelOwn(byPath, at) === undefined) {
            byPath[at] = other;
          }
        }
      }
      server = kernelLockDecidedByServer(entry.componentId, index.nodeById, index.parentOf, byPath, evaluation);
      decided[entry.componentId] = server;
    }
    entry.server = server;
  }
  return found;
}

/**
 * Whether the lock on component `id` may be one the server alone decides, so the browser may
 * have left the field editable and a changed answer on it is no forgery. The lock is the
 * browser's too when the configuration of the component or of an ancestor locks it
 * (`disabled`, `readOnly`), which both sides read alike: then never. Otherwise, when an
 * `enabledWhen` or `readonlyWhen` of the component or of an ancestor, one the server applied
 * (`kernelRuleSkipped` on the server's side), is one the browser does not apply as the server
 * does:
 * - it runs on the server alone (`run: "server"` or `"server-secret"`), so the browser ignores it;
 * - it reads `host.`: the server reads its own host context, which the browser may not have, or
 *   may hold otherwise;
 * - it reads the clock (`today()`, `age()`): the server's day may not be the day the person
 *   answered on;
 * - it reads the answer of a component whose calculation (`rules.value`) runs on the server
 *   alone, which the browser never works out (`byPath` maps a value path to its component).
 * A lock that such a rule and a rule the browser applies could both have made is counted as the
 * server's: the refusal is the same, and an honest edit is never told it was forged.
 */
export function kernelLockDecidedByServer(
  id: string,
  nodeById: Record<string, ComponentNode>,
  parentOf: Record<string, string>,
  byPath: Record<string, string>,
  evaluation?: KernelEvaluation
): boolean {
  const today = evaluation !== undefined ? evaluation.today : undefined;
  const hostKnown = evaluation !== undefined && evaluation.hostContext !== undefined;
  let server = false;
  let at: string | undefined = id;
  while (at !== undefined) {
    const node: ComponentNode | undefined = kernelOwn(nodeById, at);
    if (node === undefined) {
      break;
    }
    const base = kernelBaseSemanticState(node);
    if (base.disabled || base.readonly) {
      return false;
    }
    const rules = node.rules as Record<string, unknown> | undefined;
    for (const key of rules ? ["enabledWhen", "readonlyWhen"] : []) {
      const source: unknown = kernelOwn(rules as Record<string, unknown>, key);
      const expression = source ? kernelCompiledRule(source) : undefined;
      if (
        server ||
        expression === undefined ||
        kernelRuleSkipped(source, expression, key, "server", today, hostKnown)
      ) {
        continue;
      }
      if (
        !kernelRuleRunsOn(source, key, "browser") ||
        kernelExprReadsHost(expression) ||
        kernelExprReadsClock(expression)
      ) {
        server = true;
        continue;
      }
      for (const read of kernelExprReadPaths(expression)) {
        const reader = kernelOwn(byPath, read);
        const other = reader !== undefined ? kernelOwn(nodeById, reader) : undefined;
        const calculation: unknown = other !== undefined && other.rules ? other.rules.value : undefined;
        if (calculation && !kernelRuleRunsOn(calculation, "value", "browser")) {
          server = true;
        }
      }
    }
    at = kernelOwn(parentOf, at);
  }
  return server;
}

/**
 * Whether a form-scoped read of a calculation or a default (`path`, as the parser wrote it) can
 * only ever reach an answer a component of the form owns. A scoped read (`component`,
 * `component.`, `row.`, `ancestor.`, `host.`) reads no form key: `host.` reads the host's context,
 * a namespace of its own that no submitted key reaches. A read that leads with a name in `named`
 * (a component that holds data outside every repeating section, or the section that owns a
 * collection path, whose entries the rules read as one list) reads that component's answer or
 * into it. A read the schema defines as a key (`known`, the sanitization allowlist:
 * `items[0].qty`, a field's own data path) reads an owned key or, when the key is re-keyed by its
 * owner's id, nothing. Anything else reads the answers under a key no component owns: a host's
 * extra, a `setValue` of an unknown key, a row cell named outside its row.
 */
export function kernelReadIsOwned(path: string, named: Record<string, true>, known: Record<string, true>): boolean {
  if (
    path === "component" ||
    path.indexOf("component.") === 0 ||
    path.indexOf("row.") === 0 ||
    path.indexOf("ancestor.") === 0 ||
    path.indexOf("host.") === 0
  ) {
    return true;
  }
  const lead = kernelCalculationInput(path);
  return (lead !== "" && kernelOwn(named, lead) === true) || kernelDefinesKey(known, path);
}

/**
 * The rules that work out a stored answer and read a data key no component owns: a calculation
 * (`rules.value`) or a default (`rules.defaultValue`) with a form-scoped read
 * {@link kernelReadIsOwned} does not vouch for. One entry per rule, in document order, with the
 * first such read: `{ componentId, key, path }`. Such a form is refused on both sides as a
 * structure problem (`rule.readsUnownedKey`): the browser's calculations read every key the
 * answers hold, a host's extra among them, while the validation program reads only the keys the
 * schema defines, so a calculation over a host's `campaign` would carry it into a defined key in
 * the browser and come to something else on the server.
 *
 * The rules read are the ones the browser's `runValueRules` and {@link kernelRecomputeCalculations}
 * work out: on a component that holds data, outside every repeating section or as a field of a
 * section's entries; whatever the rule's `run`. `treeOf` reads a stored rule as its tree:
 * absent, the compiled rule ({@link kernelCompiledRule}), for a compiled definition. A rule that
 * does not parse reads nothing here.
 */
export function kernelUnownedRuleReads(
  root: ComponentNode,
  treeOf?: (source: unknown) => Expression | undefined
): Array<{ componentId: string; key: string; path: string }> {
  const found: Array<{ componentId: string; key: string; path: string }> = [];
  const index = kernelTreeIndex(root);
  const rowFields = kernelRowFields(root);
  const known = kernelKnownKeyShapes(root);
  const named = kernelRecord() as Record<string, true>;
  const owners = kernelCollectionOwners(index);
  for (const collection of Object.keys(owners)) {
    named[owners[collection] as string] = true;
  }
  /** The ids of the nodes inside a repeating section, the section itself included. */
  const inCollection = kernelRecord() as Record<string, true>;
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id) {
      continue;
    }
    const parent = kernelOwn(index.parentOf, id);
    if (node.collection !== undefined || (parent !== undefined && kernelOwn(inCollection, parent) === true)) {
      inCollection[id] = true;
    } else if (kernelClaimsData(node)) {
      named[id] = true;
    }
  }
  const keys = ["value", "defaultValue"];
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !kernelClaimsData(node) || !node.rules) {
      continue;
    }
    if (kernelOwn(inCollection, id) === true && kernelOwn(rowFields, id) === undefined) {
      continue;
    }
    const rules = node.rules as Record<string, unknown>;
    for (const key of keys) {
      const source = Object.prototype.hasOwnProperty.call(rules, key) ? rules[key] : undefined;
      let tree: Expression | undefined = undefined;
      if (source !== undefined && source !== null) {
        tree = typeof treeOf === "function" ? treeOf(source) : kernelCompiledRule(source);
      }
      if (tree === undefined) {
        continue;
      }
      const reads = kernelExprReadPaths(tree);
      for (const read of reads) {
        if (!kernelReadIsOwned(read, named, known)) {
          found.push({ componentId: id, key, path: read });
          break;
        }
      }
    }
  }
  return found;
}

/** The rule readers and the calculations, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_RULE_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelRuleContext,
  kernelResolveSemanticState,
  kernelMarkRule,
  kernelRuleRequired,
  kernelRuleValid,
  kernelRuleRowBound,
  kernelCollectionOwners,
  kernelRecordCalculationReads,
  kernelCalculationReadsKey,
  kernelRecomputeCalculations,
  kernelCalculationLoop,
  kernelLockedAnswers,
  kernelLockDecidedByServer,
  kernelReadIsOwned,
  kernelUnownedRuleReads
];
