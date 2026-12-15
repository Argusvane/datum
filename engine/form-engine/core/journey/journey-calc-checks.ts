import { isScopedExpressionPath as isScopedPath } from "../expressions/condition-shape.js";
import type { Expression } from "../expressions/expression.js";
import type { ComponentNode } from "../schema/types.js";
import { extractDependencies } from "../rules/dependencies/dependency-extractor.js";
import { journeyHoldsOwnAnswer } from "./journey-shared.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { FUNCTION_RETURNS, ancestorsOf, ruleOf } from "./journey-diagnostic-reading.js";
import {
  defaultAnswer,
  hiddenForGood,
  journeyEmptyAnswer,
  requiredRuleReadsHost,
  requiredWhenHidden,
  requiresOwnAnswer,
  sectionAbove,
  visibilityReadsHost,
  whenRule
} from "./journey-requirements.js";
import { exploreJourneyWalks, type JourneyWalkGraph, type JourneyWalkOptions } from "./journey-walks.js";

/**
 * The form's calculations through a journey: a required one that comes out empty for want of an
 * input no page asks (`calc.input-left-out`), and one reading an answer some path leaves off
 * (`calc.reads-branch`).
 */

/**
 * The number functions that come to no answer when an argument does (the evaluator's
 * `kernelExprUnaryNumber` and the number group): a `coalesce` passes over them as it passes
 * over a bare path. `sum`, `min`, `max`, `avg` and `count` are not here: they leave an empty
 * item out and come to a number.
 */
const NUMBER_OF_ONE: ReadonlySet<string> = new Set([
  "abs",
  "round",
  "floor",
  "ceil",
  "roundTo",
  "roundUp",
  "roundDown",
  "sqrt",
  "power",
  "modulo",
  "clamp",
  "number"
]);

/** What {@link checkCalculationInputs} reads a calculation against. */
interface EmptyFor {
  /** The calculated field judged: a calculation reading itself reads nothing new. */
  self: string;
  /** The calculations being read through, so one reading another in a circle ends. */
  open: Set<string>;
  /** Count an input answered by its default ({@link inputDefault}) as unanswered all the same: what the warning names. */
  defaults: boolean;
  /** The calculated field is a checkbox, for which `false` is no answer. */
  checkbox: boolean;
  /** The calculated field's type: what a literal argument is read as empty against. */
  type: string;
}

/**
 * Whether an argument of a `coalesce` reads as no answer when its inputs are missing, so that
 * the coalesce passes over it: a bare path (an unanswered field is `null`), a `null` literal,
 * arithmetic over such an argument (an operand that is no answer makes the result no answer,
 * never `NaN`), a one-value number function over one (`abs`, `round`, `floor`, `ceil`,
 * `roundTo`, `roundUp`, `roundDown`, `sqrt`, `power`, `modulo`, `clamp`, `number`), a
 * `coalesce` of only those, or an `if` with no `else` (no case holding is no answer) or whose
 * every branch is one of those. Any other expression comes to a value whatever it reads: a
 * `concat` to `""`, a `sum` to a number.
 */
function nullWhenMissing(argument: Expression): boolean {
  return (
    argument.kind === "path" ||
    (argument.kind === "literal" && (argument.value === null || argument.value === undefined)) ||
    (argument.kind === "arithmetic" && (nullWhenMissing(argument.left) || nullWhenMissing(argument.right))) ||
    (argument.kind === "call" && NUMBER_OF_ONE.has(argument.name) && argument.args.some(nullWhenMissing)) ||
    (argument.kind === "call" && argument.name === "coalesce" && argument.args.every(nullWhenMissing)) ||
    (argument.kind === "if" &&
      (argument.else === undefined ||
        (argument.cases.every((entry) => nullWhenMissing(entry.then)) && nullWhenMissing(argument.else))))
  );
}

/**
 * A required calculation that comes out empty for want of an input the journey never asks:
 * the fold holds the calculated field to its Required wherever it sits, on a
 * page or on none, so every side refuses every submission until the input is asked. The
 * node reported is the input's — itself, or the container reported whole above it — since
 * that is what a page can ask; `requiredField` is the calculated field.
 */
export function checkCalculationInputs(diagnosis: JourneyDiagnosis, reportedLeftOut: ReadonlySet<string>): void {
  const { report, index, root, journey, componentOfPath, ownerIndexes } = diagnosis;
  const leftOutUnit = (componentId: string): string | undefined =>
    [componentId, ...ancestorsOf(index, componentId).map((ancestor) => ancestor.id)].find((id) =>
      reportedLeftOut.has(id)
    );
  /**
   * How an input on no page is answered all the same: by a literal default that is not empty
   * for its type (`literal`: the browser seeds it and submits it unchanged), or by a default
   * that is a plain path to an answer a page asks (`placed`, with the component it reads: the
   * browser seeds it once that is answered, and sends it). Under this check's own assumption —
   * everything a page asks is answered — either answers the input. Any other default (a path to
   * an answer no page asks, a calculation, `host.`) may come to nothing.
   */
  const inputDefault = (node: ComponentNode): { kind: "literal" } | { kind: "placed"; source: string } | undefined => {
    const answer = defaultAnswer(node);
    if (answer === "literal") {
      return { kind: "literal" };
    }
    const rule = ruleOf(node.rules ? node.rules.defaultValue : undefined);
    if (answer !== "derived" || rule === undefined || rule.kind !== "path" || isScopedPath(rule.path)) {
      return undefined;
    }
    const source = index.nodeById.get(rule.path);
    return source !== undefined &&
      source.id !== root.id &&
      source.id !== node.id &&
      journeyHoldsOwnAnswer(source) &&
      !(source.rules && source.rules.value) &&
      ownerIndexes(source.id).length > 0
      ? { kind: "placed", source: source.id }
      : undefined;
  };
  /**
   * The inputs on no page for want of which `expression` comes out empty, as the evaluator
   * works it out with them unanswered and everything else answered: arithmetic and the
   * number and text functions come to nothing when an operand does; a `sum` and a `len` always
   * come to a number; a `concat` only comes to nothing when every argument does — an input
   * missing, or a literal blank once joined (`""`, `" "`); a `coalesce` comes to its first
   * argument that is not `null`: it passes over an argument that reads as `null` with its
   * inputs missing ({@link nullWhenMissing}: a bare path), and stops at any other, which comes
   * to a value all the same, empty when its inputs are missing (a `concat` to `""`), so it
   * comes to nothing when the inputs up to such an argument, or up to an empty
   * literal (empty for the calculated field's type), or every argument, are missing; a
   * comparison, a condition and a function returning true or false (`contains`, `empty`,
   * `startsWith`, `any`) always come to a value, except for a checkbox, where any input they
   * read may leave it unticked (`strict`); a `count` and a `today()` always come to a value; an
   * `if` comes to nothing only when every branch does for want of some input (a missing `else`
   * is a branch that comes to nothing with no input wanting, so it does not block; a branch
   * coming to a value whatever is missing means the whole may), and on a checkbox every `when`
   * counts too. A calculation read is followed into what it reads.
   */
  const emptyFor = (expression: Expression, context: EmptyFor, strict = false): ComponentNode[] => {
    switch (expression.kind) {
      case "path": {
        const read = isScopedPath(expression.path) ? undefined : componentOfPath(expression.path);
        const node = read !== undefined ? index.nodeById.get(read) : undefined;
        if (node === undefined || node.id === context.self || context.open.has(node.id)) {
          return [];
        }
        if (node.rules?.value !== undefined) {
          const calculation = ruleOf(node.rules.value);
          if (calculation === undefined) {
            return [];
          }
          context.open.add(node.id);
          const through = emptyFor(calculation, context, strict);
          context.open.delete(node.id);
          return through;
        }
        if (leftOutUnit(node.id) === undefined || (!context.defaults && inputDefault(node) !== undefined)) {
          return [];
        }
        return [node];
      }
      case "arithmetic":
      case "binary":
      case "logical": {
        // A chain (a + b + c ..., a and b and c ...) is read down its left spine with a list, not
        // by recursion, and its inputs gathered in reading order: a 20,000-term condition costs
        // neither call-stack depth nor a copy of the list per link. Arithmetic keeps `strict`; a
        // comparison or condition reads strictly, and only for a strict read or a checkbox.
        const rights: Array<{ expression: Expression; strict: boolean }> = [];
        let walk: Expression = expression;
        let held = strict;
        let blank = false;
        while (walk.kind === "arithmetic" || walk.kind === "binary" || walk.kind === "logical") {
          if (walk.kind !== "arithmetic") {
            if (!(held || context.checkbox)) {
              blank = true;
              break;
            }
            held = true;
          }
          rights.push({ expression: walk.right, strict: held });
          walk = walk.left;
        }
        const found: ComponentNode[] = blank ? [] : emptyFor(walk, context, held);
        for (let at = rights.length - 1; at >= 0; at -= 1) {
          const right = rights[at] as { expression: Expression; strict: boolean };
          for (const input of emptyFor(right.expression, context, right.strict)) {
            found.push(input);
          }
        }
        return found;
      }
      case "call": {
        if (FUNCTION_RETURNS.get(expression.name) === "boolean") {
          return strict || context.checkbox
            ? expression.args.flatMap((argument) => emptyFor(argument, context, true))
            : [];
        }
        const each = expression.args.map((argument) => emptyFor(argument, context, strict));
        if (strict) {
          return each.flat();
        }
        if (
          expression.name === "sum" ||
          expression.name === "len" ||
          expression.name === "count" ||
          expression.name === "today"
        ) {
          return [];
        }
        if (expression.name === "concat") {
          const blank = (argument: Expression): boolean =>
            argument.kind === "literal" && String(argument.value ?? "").trim() === "";
          return expression.args.every((argument, at) => blank(argument) || (each[at] as ComponentNode[]).length > 0)
            ? each.flat()
            : [];
        }
        if (expression.name === "coalesce") {
          const before: ComponentNode[] = [];
          for (let at = 0; at < expression.args.length; at += 1) {
            const argument = expression.args[at] as Expression;
            if (argument.kind === "literal") {
              if (argument.value === null || argument.value === undefined) {
                continue;
              }
              // What the calculation comes to when everything before it is missing.
              return journeyEmptyAnswer(argument.value, context.type) ? before : [];
            }
            const inputs = each[at] as ComponentNode[];
            if (inputs.length === 0) {
              return [];
            }
            before.push(...inputs);
            // Only what reads as no answer with its inputs missing is passed over: a bare path,
            // arithmetic over one, or a coalesce of nothing else. Anything else comes to a value
            // even then (a concat to "") which ends the coalesce, empty.
            if (!nullWhenMissing(argument)) {
              return before;
            }
          }
          return before;
        }
        return each.flat();
      }
      case "unary":
        return strict || context.checkbox ? emptyFor(expression.operand, context, true) : [];
      case "if": {
        if (strict || context.checkbox) {
          return [
            ...expression.cases.flatMap((entry) => [
              ...emptyFor(entry.when, context, true),
              ...emptyFor(entry.then, context, true)
            ]),
            ...(expression.else !== undefined ? emptyFor(expression.else, context, true) : [])
          ];
        }
        // Empty for want of inputs only when every branch is: a branch that comes to a value
        // whatever is missing (a literal, a sum) means the calculation may come to one; a
        // missing else comes to nothing, wanting no input, so it does not block.
        const branches = [
          ...expression.cases.map((entry) => emptyFor(entry.then, context, strict)),
          ...(expression.else !== undefined ? [emptyFor(expression.else, context, strict)] : [])
        ];
        return branches.every((inputs) => inputs.length > 0) ? branches.flat() : [];
      }
      default:
        return [];
    }
  };
  for (const node of index.order) {
    const calculation = ruleOf(node.rules?.value);
    if (
      node.id === root.id ||
      calculation === undefined ||
      requiresOwnAnswer(node) === undefined ||
      sectionAbove(index, node.id)
    ) {
      continue;
    }
    // Held to its Required here as a field is: not while hidden for good unless it opts in, and
    // not on no page when only the host decides whether it is shown or required.
    if (hiddenForGood(index, node) && !requiredWhenHidden(node)) {
      continue;
    }
    if (
      ownerIndexes(node.id).length === 0 &&
      (visibilityReadsHost(diagnosis, node.id) || requiredRuleReadsHost(node))
    ) {
      continue;
    }
    const inputsFor = (defaults: boolean): ComponentNode[] => [
      ...new Set(
        emptyFor(calculation, {
          self: node.id,
          open: new Set<string>(),
          defaults,
          checkbox: node.type === "checkbox",
          type: node.type
        })
      )
    ];
    const blocking = inputsFor(false);
    // Nothing blocks: an input answered by its default is still worth a word, as a required
    // field answered by its default is.
    const inputs =
      blocking.length > 0 ? blocking : inputsFor(true).filter((input) => inputDefault(input) !== undefined);
    const said = new Set<string>();
    for (const input of inputs) {
      const unit = leftOutUnit(input.id) as string;
      if (said.has(unit)) {
        continue;
      }
      said.add(unit);
      const from = `${node.id} is required by the form${whenRule(node)} and worked out from ${input.id}${unit === input.id ? "" : ` (in ${unit})`}, which journey "${journey.id}" never asks`;
      if (blocking.length > 0) {
        report(
          "error",
          "calc.input-left-out",
          `${from}: it comes out empty, so no submission through the journey can pass${requiresOwnAnswer(node) === "rule" ? " while that rule holds," : ""} until ${unit} is asked.`,
          { componentId: unit, required: true, requiredField: node.id }
        );
      } else {
        const answered = inputDefault(input);
        report(
          "warning",
          "calc.input-left-out",
          answered !== undefined && answered.kind === "placed"
            ? `${from}: its default is taken from ${answered.source}, which a page asks, so the form's rule is met once that is answered.`
            : `${from}: its default answer is submitted unchanged, so the form's rule is met without asking.`,
          { componentId: unit, required: false }
        );
      }
    }
  }
}

/** Calculations reading answers some path leaves off: they may be worked out without them. */
export function checkCalculationBranches(diagnosis: JourneyDiagnosis, graph: JourneyWalkGraph): void {
  const { report, index, componentOfPath, ownerIndexes } = diagnosis;
  const canLeaveOff = new Map<string, boolean>();
  for (const node of index.order) {
    const calculation = ruleOf(node.rules?.value);
    if (calculation === undefined) {
      continue;
    }
    const meet = new Set(ownerIndexes(node.id));
    const flagged = new Set<string>();
    for (const path of extractDependencies(calculation)) {
      if (isScopedPath(path)) {
        continue;
      }
      const read = componentOfPath(path);
      if (read === undefined || read === node.id || flagged.has(read)) {
        continue;
      }
      const owners = ownerIndexes(read);
      if (owners.length === 0) {
        continue;
      }
      const key = `${node.id}\u0000${read}`;
      let off = canLeaveOff.get(key);
      if (off === undefined) {
        const options: JourneyWalkOptions = { avoid: new Set(owners) };
        if (meet.size > 0) {
          options.meet = meet;
        }
        off = exploreJourneyWalks(graph, options).ends;
        canLeaveOff.set(key, off);
      }
      if (off) {
        flagged.add(read);
        report(
          "warning",
          "calc.reads-branch",
          `The calculation of ${node.id} reads ${read}, which some paths through the journey leave off, so ${node.id} may be calculated without it.`,
          { componentId: node.id }
        );
      }
    }
  }
}
