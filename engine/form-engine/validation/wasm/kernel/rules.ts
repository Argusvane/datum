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
  kernelExprReadScopedPath,
  kernelExprReadsClock,
  kernelExprReadsHost,
  type RuleEvaluationContext
} from "../../../rules/evaluator/evaluator.js";
import {
  kernelRecord,
  kernelOwn,
  kernelCompiledRule,
  kernelRuleSkipped,
  kernelFoldInSection,
  kernelRekeyById,
  kernelJsonAnswers,
  kernelJsonValue,
  kernelFoldHoldsOwnAnswer
} from "../../../core/state/submittable-fold.js";
import type { EffectiveNodeState, SemanticNodeState } from "../../../core/state/effective-state.js";
import { kernelBaseSemanticState, kernelReadEnum, kernelReadFlag } from "../../../core/state/semantic-state.js";
import type { Expression } from "../../../core/expressions/expression.js";
import { kernelCalculationInput, kernelFindCalculationCycle } from "../../../rules/dependencies/calculation-cycle.js";
import { kernelCollectionPathOf, kernelClaimsData, kernelTreeIndex, kernelValuePaths } from "./data-scope.js";
import { kernelPreparedGet, type KernelPrepared } from "./prepared.js";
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
 * drift.
 */
export function kernelRuleContext(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation
): RuleEvaluationContext {
  const ancestorValues = kernelRecord() as Record<string, unknown>;
  let parent = kernelOwn(parentOf, node.id);
  while (parent !== undefined) {
    ancestorValues[parent] = kernelOwn(pathValues, kernelOwn(pathOf, parent) ?? parent);
    parent = kernelOwn(parentOf, parent);
  }
  const context: RuleEvaluationContext = {
    values: idValues,
    componentValue: kernelOwn(pathValues, kernelOwn(pathOf, node.id) ?? node.id),
    ancestorValues
  };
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
 * rule context the browser builds ({@link kernelRuleContext}).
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
  evaluation?: KernelEvaluation
): SemanticNodeState {
  const state = kernelBaseSemanticState(node);
  const rules = node.rules;
  if (!rules) {
    return state;
  }
  const today = evaluation !== undefined ? evaluation.today : undefined;
  const hostKnown = evaluation !== undefined && evaluation.hostContext !== undefined;
  const context = kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation);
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
  evaluation?: KernelEvaluation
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
    kernelEvaluateExpression(rule, kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation)) === true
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
 */
export function kernelRuleValid(
  node: ComponentNode,
  idValues: Record<string, unknown>,
  pathValues: Record<string, unknown>,
  pathOf: Record<string, string>,
  parentOf: Record<string, string>,
  evaluation?: KernelEvaluation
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
    kernelEvaluateExpression(rule, kernelRuleContext(node, idValues, pathValues, pathOf, parentOf, evaluation)) === true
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
 * Whether an unanswered read of a calculation might have been an answer the browser held and
 * the submission left out, so the server cannot tell "the person
 * left it empty" from "the browser read it and withheld it". Only then is the calculation taken
 * on trust. `read` names a component by id. It is a withheld read when it names no data-holding
 * component of this form (a `host.` path, a collection path that is not the section's id, an entry's `row.`
 * field, a name nothing owns), when the component sits in a repeating section, when a journey
 * runs (a page the path skips drops its answers, by default excluded), or when the component can
 * be hidden (`hidden`, or a `visibleWhen`, on it or an ancestor) and does not say a hidden answer is
 * kept and sent (`hiddenValueBehavior: "retain"`; by default it is left out of the submission). A component the journey's path
 * is known to skip (`offPath`, the fold's own placement of it) is no
 * longer a maybe: withheld for certain, its read is the empty operand; one on the path is judged
 * as a form without a journey judges it. Any other component, optional
 * or required, never hidden or one whose hidden answer is retained, is an input the browser
 * would have sent had it held an answer: its absence is the person's, and the calculation is
 * worked out over the empty operand, as the browser worked it out. A section named by its id is
 * judged as a component is, its empty list of entries the unanswered read.
 */
export function kernelReadMayBeWithheld(
  read: string,
  index: { order: string[]; nodeById: Record<string, ComponentNode>; parentOf: Record<string, string> },
  journeyed: boolean,
  offPath?: Record<string, true>
): boolean {
  const node = kernelOwn(index.nodeById, read);
  if (node === undefined || !kernelClaimsData(node) || kernelFoldInSection(read, index.nodeById, index.parentOf)) {
    return true;
  }
  if (journeyed) {
    // Before the fold has placed anything (`offPath` absent) any component under a journey might
    // have been left out. Once it has, a component only on pages the path skips is withheld for
    // certain: the calculation is worked out over the empty operand, as the
    // browser's is over the settled view. Any other component is the form's own kind of input:
    // on the path and never hidden, its absence is the person's, and the
    // calculation is worked out over it; only one that can be hidden and excluded stays a maybe.
    if (offPath === undefined) {
      return true;
    }
    if (kernelOwn(offPath, read) === true) {
      return false;
    }
  }
  // Only a component whose hidden answer is kept and sent cannot have been withheld: one that says
  // `retain`, or says nothing and asks to be required or validated while hidden (the default of
  // `computeEffectiveNodeState`). By default a hidden answer is left out of the submission.
  const behavior = kernelReadEnum(node.configuration, "hiddenValueBehavior", [
    "retain",
    "clear",
    "exclude-from-submission"
  ]);
  if (
    behavior === "retain" ||
    (behavior === undefined &&
      (kernelReadEnum(node.configuration, "hiddenRequiredBehavior", ["required", "not-required"]) === "required" ||
        kernelReadEnum(node.configuration, "hiddenValidationBehavior", ["validate", "skip"]) === "validate"))
  ) {
    return false;
  }
  let current: string | undefined = read;
  while (current !== undefined) {
    const one = kernelOwn(index.nodeById, current);
    if (
      one !== undefined &&
      (kernelReadFlag(one.configuration, "hidden") ||
        (one.rules !== undefined && one.rules !== null && Boolean(one.rules.visibleWhen)))
    ) {
      return true;
    }
    current = kernelOwn(index.parentOf, current);
  }
  return false;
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
 * A calculation keeps its submitted value where the server cannot reproduce the browser's:
 * - it reads `host.` and the server supplied no host context (with one, it is worked out against
 *   it, a key the context lacks reading as no answer); or its `run` is `browser` — the author
 *   asked the server not to replay it; or it reads the clock and the context gave no day
 *   (`kernelRuleSkipped`);
 * - one of its reads comes back `undefined` and the answer might have been withheld
 *   ({@link kernelReadMayBeWithheld}) — an answer the server was not sent, maybe one the browser
 *   read while it was hidden and excluded (calculations read the stored answers). A read that
 *   cannot have been withheld (an optional input never hidden, or one whose hidden answer is
 *   retained) is the person's own empty answer, and the calculation is worked out over it as
 *   the browser worked it out (omitting an optional input cannot turn a forged
 *   result into a trusted one). A read of another calculation this side works out is answered all the same: its answer is
 *   whatever this side worked out, no answer included (arithmetic over a missing operand or by
 *   zero is `undefined`, never `NaN`), so `coalesce(ratio, 0)` is reproduced over a `ratio` that
 *   came to nothing;
 * - it is, or sits inside, a repeating section — entries are not computed one by one here.
 *
 * A calculation on a node that holds no data (a button, static HTML, a plain group) is not
 * worked out at all: such a node defines no key ({@link kernelKnownKeyShapes}), so
 * there is nowhere in the returned values for its result.
 *
 * Defaults (`rules.defaultValue`) are the person's starting answers and are not recomputed. A
 * result that serializes as the submitted value does leaves the submitted one in place, so an
 * honest submission comes back exactly as it was sent. Every read is as the envelope carries it
 * (`kernelJsonValue`): a calculation that came to no answer is no key, and reads as `undefined`
 * in the next, here and in the browser alike (a `null` sent for it, JSON's spelling of `NaN`, is
 * worked out again to no key). `recalculated` lists the
 * value paths whose answer changed, in document order; the records are prototype-free.
 *
 * `unreproduced` lists the value paths of the calculations kept as sent while a value
 * was there — one that reads `host.`, one a read of which came back unanswered in the last
 * pass — in document order: answers worked out in the browser that this side took on trust
 * ({@link kernelClientDerived}). A kept `null` (JSON's spelling of a calculation that came to
 * nothing) is no value.
 *
 * A calculation on a field of a repeating section is worked out entry by entry:
 * for each entry the values carry (`items[0].sku`, {@link kernelRowIndexes}) its
 * rule is evaluated with `row.` reading that entry's answers (keyed as the entry keys them,
 * `address.city` under a container), `rowIndex()` the entry's 1-based position among those
 * submitted and `rowCount()` how many there are, and its result laid over the entry's own key,
 * so a forged `items[0].total` is replaced. A result in `recalculated`, an entry's calculation
 * taken on trust (it reads `host.`, runs in the browser, or reads an answer the entry lacks) in
 * `unreproduced`, both by the entry's key. The entries are
 * read from the values as they came, so an entry a calculation alone would create does not
 * exist: an entry is one the person submitted a field of.
 *
 * A calculation that names a section (`sum(pluck(items, "total"))`) reads its entries as one list
 * (`kernelSectionEntries`, as the browser does), each entry's results as this side worked them
 * out, and is worked out again like any other. It runs after the calculations of the section's
 * entries, and a cycle through them is named as one. A section with no entry is
 * an unanswered read: when its entries might have been withheld (the section can be hidden and
 * excluded, or a journey may skip it), the calculation is kept as sent, as for a field. A
 * dotted read into a section (`sum(items.total)`) names no answer and is kept as sent.
 */
export function kernelRecomputeCalculations(
  root: ComponentNode,
  values: Record<string, unknown>,
  index: { order: string[]; nodeById: Record<string, ComponentNode>; parentOf: Record<string, string> },
  pathOf: Record<string, string>,
  idsByPath: Record<string, string[]>,
  evaluation?: KernelEvaluation,
  journeyed?: boolean,
  prepared?: KernelPrepared,
  offPath?: Record<string, true>
): {
  values: Record<string, unknown>;
  recalculated: string[];
  unreproduced: string[];
  converged: boolean;
  cycle?: string[];
  /** Every path a worked-out calculation reads; absent when there is none. */
  reads?: Record<string, true>;
  /** True when the last pass kept a calculation as sent because a read came back unanswered. */
  deferred?: boolean;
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
  /** The ids of `calculated`: a read of one is answered by this side's own working out. */
  const calculatedById = kernelRecord() as Record<string, true>;
  /** Each calculation's tree, by component id: a compiled rule, read once. */
  const expressions = kernelRecord() as Record<string, Expression>;
  /** Every calculation, in document order: `calculated`, and those this side skips. */
  const kept: ComponentNode[] = [];
  /** The fields of a repeating section among `kept`: where their entries keep them. */
  const rowOf = kernelRecord() as Record<string, { collection: string; suffix: string }>;
  /** `row.<key>` reads that name a calculation worked out in the entry: answered whatever the result. */
  const rowCalculated = kernelRecord() as Record<string, Record<string, true>>;
  const rowCollections = kernelRecord() as Record<string, true>;
  const rowFields = kernelPreparedGet(prepared, root, "rowFields", () => kernelRowFields(root));
  // Collection path -> section id: the rules read each section's entries as a list under its id.
  const owners = kernelPreparedGet(prepared, root, "collectionOwners", () => kernelCollectionOwners(index));
  const sections = kernelRecord() as Record<string, true>;
  for (const collection of Object.keys(owners)) {
    sections[owners[collection] as string] = true;
  }
  /** Section id -> the calculations of its entries' fields: what a read of the section reads. */
  const members = kernelRecord() as Record<string, string[]>;
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !kernelClaimsData(node)) {
      continue;
    }
    const hasRule = !!node.rules && !!node.rules.value;
    if (!hasRule && (unparsed === undefined || unparsed.indexOf(id) < 0)) {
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
    if (!inCollection || rowField !== undefined) {
      kept.push(node);
      if (rowField !== undefined) {
        rowOf[id] = rowField;
        rowCollections[rowField.collection] = true;
      }
      // A rule that does not parse is never worked out: the sent value stays and is
      // listed in `unreproduced`, a value taken on trust.
      if (expression === undefined) {
        continue;
      }
      expressions[id] = expression;
      if (
        !kernelRuleSkipped((node.rules as { value: unknown }).value, expression, "value", "server", today, hostKnown)
      ) {
        calculated.push(node);
        if (rowField !== undefined) {
          const named = kernelOwn(rowCalculated, rowField.collection) ?? kernelRecord();
          named["row." + rowField.suffix.slice(1)] = true;
          rowCalculated[rowField.collection] = named;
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
    }
  }
  if (kept.length === 0) {
    return { values, recalculated: [], unreproduced: [], converged: true };
  }
  /** Every path a worked-out calculation reads: what {@link kernelFoldSubmission} asks before it settles the view again. */
  const reads = kernelRecord() as Record<string, true>;
  for (const id of Object.keys(expressions)) {
    for (const read of kernelExprReadPaths(expressions[id] as Expression)) {
      const input = kernelCalculationInput(read);
      reads[read] = true;
      if (input !== "") {
        reads[input] = true;
      }
    }
  }
  /** The calculations in document order: how a cycle is named, whatever order they run in. */
  const documented = calculated.slice();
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
  // The calculations the last pass could not work out, by the value path of the answer: a read came back unanswered.
  let unanswered = kernelRecord() as Record<string, true>;
  let converged = calculated.length === 0;
  /** The calculations that changed in the last pass: what is named when no static cycle is. */
  let lastChanged: string[] = [];
  const hasRows = Object.keys(rowCollections).length > 0;
  // The browser's bound: a pass per calculation, and one to see nothing change.
  for (let pass = 0; pass <= calculated.length + 1 && !converged; pass += 1) {
    let changed = false;
    lastChanged = [];
    unanswered = kernelRecord() as Record<string, true>;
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
        // Where reproducibility is decided: every path the calculation reads must come back
        // answered from the context, which holds the answers by component id and the node's own
        // and ancestors' values (and an entry's, under `row.`), or name another calculation
        // this side works out: that one's answer is known here whatever it is, no answer
        // included, so `coalesce(ratio, 0)` over a `ratio` divided by a missing or zero
        // household is worked out again, not taken on trust.
        // A read of a repeating section (`lines` in `sum(pluck(lines, "price"))`) is its entries
        // as one list; a section with no entry is unanswered, for its entries may have been
        // withheld as a field's answer may.
        let reproducible = true;
        const named = rowField !== undefined ? kernelOwn(rowCalculated, rowField.collection) : undefined;
        for (const read of kernelExprReadPaths(expression)) {
          const got = kernelExprReadScopedPath(read, context);
          if (
            (got === undefined || (Array.isArray(got) && got.length === 0 && kernelOwn(sections, read) === true)) &&
            !(hostKnown && read.indexOf("host.") === 0) &&
            kernelOwn(calculatedById, read) !== true &&
            (named === undefined || kernelOwn(named, read) !== true) &&
            kernelReadMayBeWithheld(read, index, journeyed === true, offPath)
          ) {
            reproducible = false;
            break;
          }
        }
        if (!reproducible) {
          unanswered[rowField !== undefined ? path : node.id] = true;
          continue;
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
  if (!converged) {
    const ids: string[] = [];
    const inputs: string[][] = [];
    for (const node of documented) {
      const reads: string[] = [];
      for (const read of kernelExprReadPaths(expressions[node.id] as Expression)) {
        const input = kernelCalculationInput(read);
        if (input !== "" && kernelOwn(calculatedById, input) === true) {
          reads.push(input);
        }
        // A read of a section reads the calculations of its entries: `total` summing a column
        // that reads `total` back is a cycle.
        for (const member of input !== "" ? (kernelOwn(members, input) ?? []) : []) {
          reads.push(member);
        }
      }
      ids.push(node.id);
      inputs.push(reads);
    }
    cycle = kernelFindCalculationCycle(ids, inputs);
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
      if (kernelOwn(unanswered, rowField !== undefined ? path : node.id) !== true) {
        workedOut[path] = true;
      }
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
      if (kernelOwn(unanswered, rowField !== undefined ? path : node.id) === true || skipped) {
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
    deferred: boolean;
    workedOut: Record<string, true>;
  } = {
    values: working,
    recalculated,
    unreproduced,
    converged,
    reads,
    deferred: Object.keys(unanswered).length > 0,
    workedOut
  };
  if (cycle !== undefined) {
    outcome.cycle = cycle;
  }
  return outcome;
}

/**
 * The answers sent for locked components that are not the answers the form holds there: a
 * component the settled fold reads as disabled or read-only (`configuration.disabled` /
 * `readonly`, `rules.enabledWhen` / `readonlyWhen`, or an ancestor's) whose answer is submitted,
 * that holds an answer of its own outside any repeating section, is no calculation (those are
 * worked out again) and has a `rules.defaultValue`. The person cannot change such an answer, so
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
 * JSON), so `100` and `100.0` agree and `null` is no answer.
 */
export function kernelLockedAnswers(
  root: ComponentNode,
  values: Record<string, unknown>,
  effective: Record<string, EffectiveNodeState>,
  evaluation?: KernelEvaluation,
  prepared?: KernelPrepared
): Array<{ componentId: string; path: string; expected: unknown }> {
  const found: Array<{ componentId: string; path: string; expected: unknown }> = [];
  const index = kernelPreparedGet(prepared, root, "tree", () => kernelTreeIndex(root));
  const pathOf = kernelPreparedGet(prepared, root, "pathOf", () => kernelValuePaths(root));
  const hostKnown = evaluation !== undefined && evaluation.hostContext !== undefined;
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || id === root.id || !node.rules || node.rules.value || !kernelFoldHoldsOwnAnswer(node)) {
      continue;
    }
    const state = kernelOwn(effective, id);
    if (state === undefined || !state.submitValue || (!state.disabled && !state.readonly)) {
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
    if (inSection) {
      continue;
    }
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
    const path = kernelOwn(pathOf, id) ?? id;
    const sent = kernelJsonValue(kernelOwn(values, path));
    const held = expected === null ? undefined : expected;
    const given = sent === null ? undefined : sent;
    if (kernelStableStringify(given) !== kernelStableStringify(held)) {
      found.push({ componentId: id, path, expected: held });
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
  kernelReadMayBeWithheld,
  kernelRecomputeCalculations,
  kernelLockedAnswers
];
