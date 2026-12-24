/**
 * Write a test for a rule ("Scaffold from a rule"): the Untested list's and
 * the Logic editor's button turn one Logic rule into the scenarios that pin it. The scaffold is a
 * starting point an author edits, so it is written for the shapes a person would write by hand
 * and says so when it cannot:
 *
 * - A condition that compares one path with a literal (`=`, `!=`, an ordering, `in (...)` and
 *   `between`, which the formula parser lowers to `or` / `and` of comparisons, a bare boolean
 *   path, `not(...)`, and `and` / `or` of those) is solved for both truths: the "holds" case sets
 *   the answers that make it true, the "does not hold" case the answers that make it false, and
 *   each case expects what the rule's kind promises (visible and hidden, required and optional,
 *   an error on the field and none...). Several comparisons of one field are solved together
 *   (`between 3 and 5` sets a value inside), choosing among the bounds, a step beside them, the
 *   field's own options and a few plain samples, so the literal is always one the condition
 *   accepts or refuses as the case says, and one the field's own limits take where there is one.
 *   A `row.` read is the cell stored under that key in the target's own row.
 * - Anything else (a path compared with another path, a function call, an `ancestor.` read, a
 *   field the form calculates, whose own formula's answers are the ones to set) writes the `set`
 *   lines with an empty text and a trailing `# pick a value that makes "..."`
 *   comment, and the scaffold's `note` says so. The empty text is a literal the parser reads, so
 *   the source still parses; the author fills it in.
 *
 * Every source written here parses with `kernelParseFormTests` as exactly one scenario: a source
 * that did not (a formula the test language lexes differently from the rule language) is dropped
 * rather than offered, because a scaffold the panel would open as a problem is worse than none.
 * The words are the catalog's (`tests.scaffold.*`), the literals are `testsLiteral`'s.
 */
import type { Expression } from "../../core/expressions/expression.js";
import { kernelCompileDefinition, kernelRegexRisky } from "../../core/expressions/compile.js";
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import type { FormulaFunctionSignature } from "../../core/expressions/formula-types.js";
import { kernelFormTestIsIsoDay, kernelParseFormTests } from "../../core/form-tests/form-test-parse.js";
import { journeyOwnership, journeyPath } from "../../core/journey/journey-path.js";
import { dataGridSettingsOf, isDataGrid } from "../../core/schema/data-grid.js";
import { kernelAnswerBoundCode, kernelAnswerBounds } from "../../core/schema/answer-kinds.js";
import { readInlineOptions } from "../../core/schema/inline-options.js";
import { readJourneys } from "../../core/schema/journey.js";
import { countCharacters, readLengthLimits } from "../../core/schema/length-limits.js";
import type { ComponentNode, FormDefinition } from "../../core/schema/types.js";
import { buildDataPaths, buildRowCollections, buildRowKeys, holdsData } from "../../core/tree/data-scope.js";
import { evaluateExpression, kernelExprReadsClock } from "../../core/rules/evaluator/evaluator.js";
import { compilePattern } from "../../validation/core/field-constraints.js";
import { withBaseTypes } from "../../registry/kinds.js";
import type { BuilderTextOptions } from "../logic/builder-texts.js";
import { ruleExpression } from "../property-editor/rule-source.js";
import { COVERABLE_KINDS } from "../logic/coverage.js";
import { conditionSentence } from "../logic/logic-model.js";
import type { LogicRule, LogicRuleKind } from "../logic/logic-types.js";
import { testsLiteral, testsStringLiteral } from "./tests-accept.js";
import { testsFormulaName, testsValueCheckHead } from "./tests-names.js";
import type { TestsNaming, TestsScaffold } from "./tests-model.js";
import { builderText } from "./tests-texts-en.js";
import { collectNodes } from "../../core/tree/walk.js";

/** The rule kinds the scaffold writes a test for: the ones coverage can see (the language has no statement for the rest). */
export const scaffoldableKinds: readonly LogicRuleKind[] = COVERABLE_KINDS;

/**
 * The day a scaffold gives the clock when its condition reads it (`given today`), so a rule such
 * as `event_date >= today()` is solved against a day the test fixes and not the day it is run.
 */
const SCAFFOLD_DAY = "2026-01-01";

/** The longest name a scaffold gives a scenario; the condition is cut with an ellipsis past it. */
const NAME_LENGTH = 110;

/** The longest text a scaffold writes to reach a field's `minLength`; a longer one is left to the author. */
const MAX_SAMPLE_LENGTH = 500;

/** At most this many `add row` lines for a row-limit scenario; a larger limit is left to the author. */
const MAX_ROW_LINES = 30;

type Operator = "eq" | "neq" | "lt" | "lte" | "gt" | "gte";
type Scalar = string | number | boolean;

/** One fact the condition asks of one answer: `key` is a component id, or `host.<name>` for the host's value. */
interface Constraint {
  key: string;
  op: Operator;
  value: Scalar;
}

const INVERSE: Record<Operator, Operator> = { eq: "neq", neq: "eq", lt: "gte", gte: "lt", gt: "lte", lte: "gt" };
const FLIPPED: Record<Operator, Operator> = { eq: "eq", neq: "neq", lt: "gt", gt: "lt", lte: "gte", gte: "lte" };

interface Context {
  root: ComponentNode;
  definition: FormDefinition;
  naming: TestsNaming;
  signatures: FormulaFunctionSignature[];
  text: BuilderTextOptions | undefined;
  /** Every component by id, a design system's type read as its base in the definition's `kinds` map. */
  nodes: Map<string, ComponentNode>;
  /** The cells of the row the rule's target sits in, by the key `row.` reads them by; empty outside a collection. */
  cells: Map<string, string>;
  dataPaths: Map<string, string>;
  /** The components a show rule may hide, their own or that of one they sit in: a hidden answer has no value to calculate with. */
  hideable: Set<string>;
  hasJourneys: boolean;
}

/** The lines of one scenario, in the order the language wants them: givens, rows, sets, then the steps. */
interface Lines {
  givens: string[];
  rows: string[];
  sets: string[];
  steps: string[];
  /** A value could not be chosen: the lines carry a comment for the author. */
  picks: boolean;
  /** What the sets and givens chose, by component id and by host key: the answers a journey's path is predicted from. */
  values: Record<string, unknown>;
  host: Record<string, unknown>;
}

function emptyLines(): Lines {
  return { givens: [], rows: [], sets: [], steps: [], picks: false, values: {}, host: {} };
}

function nodeIndex(root: ComponentNode): Map<string, ComponentNode> {
  return new Map(collectNodes(root).map((node) => [node.id, node]));
}

// --- paths ---------------------------------------------------------------------------------------

/**
 * Where a component's answer is named in a test: its data path, with the first row of every
 * repeating section (`items[0].qty`) and the `add row` lines that make those rows exist.
 */
function pathOf(ctx: Context, id: string): { path: string; rows: string[] } {
  const stored = ctx.dataPaths.get(id) ?? id;
  const rows: string[] = [];
  let path = "";
  let rest = stored;
  let shape = "";
  for (let at = rest.indexOf("[]"); at >= 0; at = rest.indexOf("[]")) {
    path += `${rest.slice(0, at)}`;
    shape += `${rest.slice(0, at)}`;
    // A data grid opens with rows, so its first row is already there; any other
    // repeating section opens empty and the test adds the row it answers in.
    if (initialRowsOf(ctx, shape) < 1) {
      rows.push(`add row to ${path}`);
    }
    path += "[0]";
    shape += "[]";
    rest = rest.slice(at + 2);
  }
  return { path: path + rest, rows };
}

/** How many rows the collection at `dataPath` (`items`, `items[].sub`) opens with: a data grid's `initialRows`, else none. */
function initialRowsOf(ctx: Context, dataPath: string): number {
  for (const [id, path] of ctx.dataPaths) {
    const node = ctx.nodes.get(id);
    if (path === dataPath && node !== undefined && node.collection !== undefined) {
      return isDataGrid(node) ? dataGridSettingsOf(node).initialRows : 0;
    }
  }
  return 0;
}

function addRows(lines: Lines, rows: readonly string[]): void {
  for (const row of rows) {
    if (!lines.rows.includes(row)) {
      lines.rows.push(row);
    }
  }
}

// --- reading a condition -------------------------------------------------------------------------

/** The value an operand stands for: a literal, or `today()` as the scaffold's fixed day. Anything else is not a value. */
function valueOf(expression: Expression): Scalar | undefined {
  if (expression.kind === "literal") {
    const value = expression.value;
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined;
  }
  if (expression.kind === "call" && expression.name === "today" && expression.args.length === 0) {
    return SCAFFOLD_DAY;
  }
  return undefined;
}

/** Whether a test can set the component's answer: not a collection, nor a field the form calculates. */
function settable(node: ComponentNode | undefined): node is ComponentNode {
  return node !== undefined && holdsData(node) && node.collection === undefined && node.rules?.value === undefined;
}

/** The component a path reads: by its id, or by its key in the target's own row (`row.<key>`). */
function nodeAt(path: string, ctx: Context): ComponentNode | undefined {
  if (path.startsWith("row.")) {
    return ctx.nodes.get(ctx.cells.get(path.slice(4)) ?? "");
  }
  return path === "component" ? undefined : ctx.nodes.get(path);
}

/** What the scaffold sets or gives for a path: the id of the component it reads, or `host.<key>`; `undefined` when it can do neither. */
function settableKey(path: string, ctx: Context): string | undefined {
  if (path.startsWith("host.")) {
    return path === "host." ? undefined : path;
  }
  const node = nodeAt(path, ctx);
  return settable(node) && node.type !== "checkboxes" ? node.id : undefined;
}

/** Collects the constraints that make `expression` evaluate to `want`; false when its shape is not one the scaffold reads. */
function collect(expression: Expression, want: boolean, out: Constraint[], ctx: Context): boolean {
  switch (expression.kind) {
    case "path": {
      const key = settableKey(expression.path, ctx);
      if (key === undefined) {
        return false;
      }
      out.push({ key, op: "eq", value: want });
      return true;
    }
    case "unary":
      return collect(expression.operand, !want, out, ctx);
    case "binary": {
      let path: string | undefined;
      let value: Scalar | undefined;
      let op: Operator = expression.operator;
      if (expression.left.kind === "path" && (value = valueOf(expression.right)) !== undefined) {
        path = expression.left.path;
      } else if (expression.right.kind === "path" && (value = valueOf(expression.left)) !== undefined) {
        path = expression.right.path;
        op = FLIPPED[op];
      }
      const key = path !== undefined ? settableKey(path, ctx) : undefined;
      if (key === undefined || value === undefined) {
        return false;
      }
      out.push({ key, op: want ? op : INVERSE[op], value });
      return true;
    }
    case "logical": {
      // One failing side is enough to fail an `and`, one holding side to hold an `or`; the other two
      // truths need both sides. Where the preferred side is not readable, the other may be.
      const both = expression.operator === "and" ? want : !want;
      if (both) {
        return collect(expression.left, want, out, ctx) && collect(expression.right, want, out, ctx);
      }
      for (const side of [expression.left, expression.right]) {
        const attempt: Constraint[] = [];
        if (collect(side, want, attempt, ctx)) {
          out.push(...attempt);
          return true;
        }
      }
      return false;
    }
    default:
      return false;
  }
}

/** `value` against `bound` by `op`; an operator other than `lt`, `lte` and `gt` compares as `gte`. */
function ordered<T extends number | string>(op: Operator, value: T, bound: T): boolean {
  if (op === "lt") {
    return value < bound;
  }
  if (op === "lte") {
    return value <= bound;
  }
  if (op === "gt") {
    return value > bound;
  }
  return value >= bound;
}

function satisfies(value: Scalar, constraint: Constraint): boolean {
  const bound = constraint.value;
  switch (constraint.op) {
    case "eq":
      return value === bound;
    case "neq":
      return value !== bound;
    default:
      break;
  }
  if (typeof value === "number" && typeof bound === "number") {
    return ordered(constraint.op, value, bound);
  }
  if (
    typeof value === "string" &&
    typeof bound === "string" &&
    kernelFormTestIsIsoDay(value) &&
    kernelFormTestIsIsoDay(bound)
  ) {
    return ordered(constraint.op, value, bound);
  }
  return false;
}

/** The day beside a `YYYY-MM-DD` day, `step` days on. */
function dayBeside(day: string, step: number): string {
  const at = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + step));
  const pad = (value: number, width: number): string => String(value).padStart(width, "0");
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1, 2)}-${pad(at.getUTCDate(), 2)}`;
}

/** The values worth trying for one answer, in the order a person would reach for them. */
function candidatesFor(constraints: readonly Constraint[], node: ComponentNode | undefined): Scalar[] {
  const out: Scalar[] = [];
  const add = (value: Scalar): void => {
    if (!out.includes(value)) {
      out.push(value);
    }
  };
  for (const constraint of constraints) {
    add(constraint.value);
  }
  // A choice's own options before a step beside the bound: `kind = 2` does not hold for another
  // option of the field, never for a 3 the field cannot hold.
  if (node !== undefined) {
    for (const option of readInlineOptions(node.configuration)) {
      add(option.value);
    }
  }
  for (const constraint of constraints) {
    if (typeof constraint.value === "number") {
      add(constraint.value + 1);
      add(constraint.value - 1);
    } else if (typeof constraint.value === "string" && kernelFormTestIsIsoDay(constraint.value)) {
      add(dayBeside(constraint.value, 1));
      add(dayBeside(constraint.value, -1));
    }
  }
  const first = constraints[0]?.value;
  if (typeof first === "boolean") {
    add(true);
    add(false);
  } else if (typeof first === "number") {
    add(0);
    add(1);
  } else {
    add("x");
    add("y");
    add("");
  }
  const sample = node !== undefined ? sampleAnswer(node) : undefined;
  if (sample !== undefined) {
    add(sample);
  }
  return out;
}

const configurationOf = (node: ComponentNode): Record<string, unknown> =>
  (node.configuration ?? {}) as Record<string, unknown>;

/**
 * Whether the field's own limits (`min` and `max`, the lengths, the pattern) let `value` through,
 * read as the check reads them: a value they refuse gets their error, never the rule's.
 */
function takes(node: ComponentNode, value: unknown): boolean {
  const configuration = configurationOf(node);
  const { min, max } = kernelAnswerBounds(node.type, configuration);
  if (kernelAnswerBoundCode(node.type, value, min, max) !== null) {
    return false;
  }
  if (typeof value !== "string") {
    return true;
  }
  const { minLength = 0, maxLength = Infinity } = readLengthLimits(configuration);
  const length = countCharacters(value);
  const { pattern } = configuration;
  return (
    length >= minLength &&
    length <= maxLength &&
    (typeof pattern !== "string" ||
      pattern === "" ||
      (!kernelRegexRisky(pattern) && compilePattern(pattern)?.test(value) === true))
  );
}

/**
 * An answer a field can hold, for a field the condition does not decide: its first option, else
 * one plain value of its type, moved inside the field's limits. An empty text where none is found
 * (a pattern the plain text does not match, a very long minimum), for the author to fill in.
 * `undefined` for an answer no literal spells as one value (a list,
 * a file, a collection, a container) and for a field the form calculates.
 */
function sampleAnswer(node: ComponentNode): Scalar | undefined {
  if (!settable(node) || node.type === "checkboxes" || node.type === "file") {
    return undefined;
  }
  const first = readInlineOptions(node.configuration)[0]?.value;
  if (typeof first === "string" || typeof first === "number" || typeof first === "boolean") {
    return first;
  }
  if (node.type === "checkbox") {
    return true;
  }
  const configuration = configurationOf(node);
  let value: Scalar;
  if (node.type === "number" || node.type === "date") {
    const { min, max } = kernelAnswerBounds(node.type, configuration);
    value = node.type === "number" ? 1 : SCAFFOLD_DAY;
    if (min !== null && value < min) {
      value = min;
    } else if (max !== null && value > max) {
      value = max;
    }
  } else {
    value = "x".repeat(Math.min(readLengthLimits(configuration).minLength ?? 1, MAX_SAMPLE_LENGTH));
  }
  return takes(node, value) ? value : "";
}

/**
 * One value per key that satisfies every constraint on it, in the order the keys first appear, one
 * the field's own limits take where there is one; `undefined` when a key has none.
 */
function solve(constraints: readonly Constraint[], ctx: Context): Array<{ key: string; value: Scalar }> | undefined {
  const order: string[] = [];
  const byKey = new Map<string, Constraint[]>();
  for (const constraint of constraints) {
    const list = byKey.get(constraint.key);
    if (list === undefined) {
      order.push(constraint.key);
      byKey.set(constraint.key, [constraint]);
    } else {
      list.push(constraint);
    }
  }
  const solved: Array<{ key: string; value: Scalar }> = [];
  for (const key of order) {
    const list = byKey.get(key) as Constraint[];
    const node = ctx.nodes.get(key);
    const values = candidatesFor(list, node).filter((candidate) =>
      list.every((constraint) => satisfies(candidate, constraint))
    );
    const value = values.find((candidate) => node === undefined || takes(node, candidate)) ?? values[0];
    if (value === undefined || testsLiteral(value) === undefined) {
      return undefined;
    }
    solved.push({ key, value });
  }
  return solved;
}

// --- one scenario's lines ------------------------------------------------------------------------

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function cut(text: string): string {
  const line = oneLine(text);
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1)}…` : line;
}

/** The expression a rule is about: a rule that stores no tree is read from its formula text. */
function expressionOf(rule: LogicRule, ctx: Context): Expression | undefined {
  if (rule.expression !== undefined) {
    return rule.expression;
  }
  const parsed = kernelParseFormula(rule.formula, ctx.signatures);
  return parsed.ok ? parsed.expression : undefined;
}

/** The comment that leaves a line's value to the author. */
function pickComment(rule: LogicRule, want: boolean, ctx: Context): string {
  return `# ${builderText(want ? "tests.scaffold.pick.true" : "tests.scaffold.pick.false", { formula: oneLine(rule.formula).replace(/"/g, "'") }, ctx.text)}`;
}

/**
 * The givens and sets that make `condition` true or false. When the condition cannot be solved, the
 * sets are the answers it reads with an empty text, the first marked with the pick-a-value comment.
 */
function conditionLines(rule: LogicRule, condition: Expression | undefined, want: boolean, ctx: Context): Lines {
  const lines = emptyLines();
  if (condition !== undefined && kernelExprReadsClock(condition)) {
    lines.givens.push(`given today = ${testsLiteral(SCAFFOLD_DAY) as string}`);
  }
  const constraints: Constraint[] = [];
  const solved =
    condition !== undefined && collect(condition, want, constraints, ctx) ? solve(constraints, ctx) : undefined;
  if (solved !== undefined) {
    for (const { key, value } of solved) {
      const literal = testsLiteral(value) as string;
      if (key.startsWith("host.")) {
        lines.givens.push(`given ${key} = ${literal}`);
        lines.host[key.slice(5)] = value;
        continue;
      }
      lines.values[key] = value;
      const placed = pathOf(ctx, key);
      addRows(lines, placed.rows);
      lines.sets.push(`set ${placed.path} = ${literal}`);
    }
    return lines;
  }
  lines.picks = true;
  const comment = pickComment(rule, want, ctx);
  const reads = nodesRead(condition, ctx);
  if (reads.length === 0) {
    // Nothing to set (a rule that reads only the host or the clock): the comment stands alone.
    lines.sets.push(comment);
    return lines;
  }
  reads.forEach((node, index) => {
    const placed = pathOf(ctx, node.id);
    addRows(lines, placed.rows);
    lines.sets.push(`set ${placed.path} = ""${index === 0 ? `  ${comment}` : ""}`);
  });
  return lines;
}

/** A scenario's source: the header, then the lines in the language's order, each indented. */
function sourceOf(name: string, lines: Lines, ctx: Context, withNone: boolean): string {
  const head = withNone && ctx.hasJourneys ? ["given journey = none", ...lines.givens] : lines.givens;
  const body = [...head, ...lines.rows, ...lines.sets, ...lines.steps];
  return [`test ${testsStringLiteral(name)}`, ...body.map((line) => `  ${line}`)].join("\n");
}

function wordedCondition(condition: Expression | undefined, ctx: Context): string {
  if (condition === undefined) {
    return "";
  }
  const tokens = conditionSentence(condition, {
    root: ctx.root,
    locale: ctx.text?.locale,
    catalog: ctx.text?.catalog,
    labelOf: (id) => ctx.naming.labelOf(id)
  });
  return cut(tokens.map((token) => token.text).join(""));
}

function targetName(rule: LogicRule, ctx: Context): string {
  if (rule.target.type === "journey-page") {
    return ctx.naming.pageLabelOf(rule.target.id) ?? rule.target.label;
  }
  if (rule.target.type === "pdf-layout") {
    return ctx.naming.layoutLabelOf(rule.target.id) ?? rule.target.label;
  }
  return ctx.naming.labelOf(rule.target.id) ?? rule.target.label;
}

// --- the kinds -----------------------------------------------------------------------------------

interface Entry {
  name: string;
  source: string;
  picks: boolean;
}

/** What the four state-like kinds expect on the target when their condition holds and when it does not. */
const STATES: Record<string, { key: string; holds: string; fails: string }> = {
  show: { key: "show", holds: "visible", fails: "hidden" },
  "show-step": { key: "show", holds: "visible", fails: "hidden" },
  hide: { key: "hide", holds: "hidden", fails: "visible" },
  "hide-step": { key: "hide", holds: "hidden", fails: "visible" },
  require: { key: "require", holds: "required", fails: "optional" },
  enable: { key: "enable", holds: "enabled", fails: "disabled" },
  readonly: { key: "readonly", holds: "readonly", fails: "editable" }
};

function stateEntries(rule: LogicRule, expression: Expression | undefined, ctx: Context): Entry[] {
  const state = STATES[rule.kind] as { key: string; holds: string; fails: string };
  // A Hide rule is stored as visibleWhen over `not(...)`; its sentence and its cases speak of the inner condition.
  const condition =
    (rule.kind === "hide" || rule.kind === "hide-step") && expression?.kind === "unary"
      ? expression.operand
      : expression;
  const target = targetName(rule, ctx);
  const sentence = wordedCondition(condition, ctx);
  const placed = pathOf(ctx, rule.target.id);
  const entries: Entry[] = [];
  for (const holds of [true, false]) {
    const lines = conditionLines(rule, condition, holds, ctx);
    addRows(lines, placed.rows);
    lines.steps.push(`expect ${placed.path} ${holds ? state.holds : state.fails}`);
    const name = builderText(
      `tests.scaffold.name.${state.key}.${holds ? "holds" : "fails"}` as "tests.scaffold.name.show.holds",
      { target, condition: sentence },
      ctx.text
    );
    entries.push({ name, source: sourceOf(name, lines, ctx, true), picks: lines.picks });
  }
  return entries;
}

function validateEntries(rule: LogicRule, expression: Expression | undefined, ctx: Context): Entry[] {
  const target = targetName(rule, ctx);
  const sentence = wordedCondition(expression, ctx);
  const placed = pathOf(ctx, rule.target.id);
  const entries: Entry[] = [];
  // A `validWhen` is not run on an empty answer: a condition that reads another field leaves the
  // target to answer (what its formula reads, when the form calculates it), or the refused case
  // could never fail.
  const node = ctx.nodes.get(rule.target.id);
  const answers = nodesRead(ruleExpression(node?.rules?.value, ctx.signatures), ctx);
  if (settable(node)) {
    answers.push(node);
  }
  for (const holds of [true, false]) {
    const lines = conditionLines(rule, expression, holds, ctx);
    addRows(lines, placed.rows);
    for (const node of answers) {
      const read = pathOf(ctx, node.id);
      const at = lines.sets.findIndex((line) => line.startsWith(`set ${read.path} =`));
      const value = at < 0 ? sampleAnswer(node) : lines.values[node.id];
      if (value === undefined) {
        continue;
      }
      // An answer the field's own limits refuse gets their error and not the rule's: it is the author's to pick.
      const pick = (at < 0 && value === "") || !takes(node, value);
      const comment = pick ? `  ${pickComment(rule, holds, ctx)}` : "";
      lines.picks ||= pick;
      if (at < 0) {
        addRows(lines, read.rows);
        lines.values[node.id] = value;
        lines.sets.push(`set ${read.path} = ${testsLiteral(value) as string}${comment}`);
      } else {
        lines.sets[at] += comment;
      }
    }
    lines.steps.push("check", holds ? `expect no error on ${placed.path}` : `expect error on ${placed.path}: rule`);
    const name = builderText(
      holds ? "tests.scaffold.name.validate.holds" : "tests.scaffold.name.validate.fails",
      { target, condition: sentence },
      ctx.text
    );
    entries.push({ name, source: sourceOf(name, lines, ctx, true), picks: lines.picks });
  }
  return entries;
}

/**
 * Every path an expression reads, as written, each once, in the order they appear, a field the
 * form calculates followed by what its own formula reads: those are the answers a test can set.
 */
function pathsRead(expression: Expression | undefined, ctx: Context): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value === null || typeof value !== "object") {
      return;
    }
    const node = value as { kind?: unknown; path?: unknown };
    if (node.kind === "path" && typeof node.path === "string") {
      if (!out.includes(node.path)) {
        out.push(node.path);
        walk(ruleExpression(nodeAt(node.path, ctx)?.rules?.value, ctx.signatures));
      }
      return;
    }
    Object.values(value).forEach(walk);
  };
  walk(expression);
  return out;
}

/** The components among {@link pathsRead} that a test can set. */
function nodesRead(expression: Expression | undefined, ctx: Context): ComponentNode[] {
  return pathsRead(expression, ctx)
    .map((path) => nodeAt(path, ctx))
    .filter(settable);
}

function calculateEntries(rule: LogicRule, expression: Expression | undefined, ctx: Context): Entry[] {
  const target = targetName(rule, ctx);
  const formula = cut(rule.formula);
  const placed = pathOf(ctx, rule.target.id);
  const lines = emptyLines();
  addRows(lines, placed.rows);
  if (expression !== undefined && kernelExprReadsClock(expression)) {
    lines.givens.push(`given today = ${testsLiteral(SCAFFOLD_DAY) as string}`);
  }
  // Give the numbers the formula reads a value, so the check compares a sum and not two empty answers.
  const given: Record<string, unknown> = {};
  const cells: Record<string, unknown> = {};
  // Whether the formula reads what the lines do not say: a calculated answer, a default, a list, or whether
  // a field, the row's own calculation included, is shown.
  let unknown = placed.path.includes("[") && ctx.hideable.has(rule.target.id);
  for (const path of pathsRead(expression, ctx)) {
    const node = nodeAt(path, ctx);
    unknown ||= node !== undefined && ctx.hideable.has(node.id);
    if (settable(node) && node.type === "number") {
      const read = pathOf(ctx, node.id);
      const value = 2 + lines.sets.length;
      addRows(lines, read.rows);
      lines.sets.push(`set ${read.path} = ${value}`);
      if (path.startsWith("row.")) {
        cells[path.slice(4)] = value;
      } else {
        given[path] = value;
      }
    } else if (
      node === undefined
        ? !isScopedExpressionPath(path)
        : node.collection !== undefined || (node.rules?.value ?? node.rules?.defaultValue) !== undefined
    ) {
      unknown = true;
    }
  }
  // The judge reads no row scope (`row.`, `ancestor.`): a row's calculation, or one inside a
  // collection, is checked against the value the lines' answers give, at the row's path.
  const inRow = placed.path.includes("[") || /(^|[^A-Za-z0-9_.])(row|ancestor)\./.test(rule.formula);
  // A row that holds no answer calculates nothing: one the formula reads no cell of answers another.
  const row = placed.path.slice(0, placed.path.lastIndexOf("[0].") + 4);
  if (placed.path.includes("[0].") && !lines.sets.some((line) => line.startsWith(`set ${row}`))) {
    const fill = rowFillOf(ctx, row);
    if (fill !== undefined) {
      lines.sets.push(`set ${row}${fill.key} = ${fill.literal}`);
      cells[fill.key] = fill.answer;
    } else {
      unknown = true;
    }
  }
  let picks = false;
  if (!unknown && expression !== undefined && expression.kind === "literal" && expression.value !== null) {
    lines.steps.push(`${testsValueCheckHead(placed.path)} ${testsLiteral(expression.value) as string}`);
  } else if (inRow) {
    let worked: unknown;
    try {
      worked =
        expression !== undefined && !unknown
          ? evaluateExpression(expression, { values: given, rowValues: cells, today: SCAFFOLD_DAY })
          : undefined;
    } catch {
      worked = undefined;
    }
    const literal =
      worked !== null && worked !== undefined && !(typeof worked === "number" && !Number.isFinite(worked))
        ? testsLiteral(worked)
        : undefined;
    if (literal !== undefined) {
      lines.steps.push(`${testsValueCheckHead(placed.path)} ${literal}`);
    } else {
      picks = true;
      lines.steps.push(`${testsValueCheckHead(placed.path)} ""  ${pickComment(rule, true, ctx)}`);
    }
  } else {
    // `=` binds tighter than the logical operators and looser than arithmetic: only a formula that
    // is not arithmetic, a name or a call needs its brackets (a bracket round a literal is a list).
    const bare =
      expression !== undefined &&
      (expression.kind === "arithmetic" || expression.kind === "path" || expression.kind === "call");
    const text = oneLine(rule.formula);
    lines.steps.push(`expect ${testsFormulaName(rule.target.id, true)} = ${bare ? text : `(${text})`}`);
  }
  const name = builderText("tests.scaffold.name.calculate", { target, formula }, ctx.text);
  return [{ name, source: sourceOf(name, lines, ctx, true), picks }];
}

/**
 * The cell a scenario answers so a row holds an answer: the first field of the rows at `row`
 * (`items[0].`; not one of a section nested in them) that a sample answer fits and that no rule or
 * setting keeps from being set. `key` is its path within a row, `literal` the answer as a test
 * writes it; `undefined` when the rows have no such cell.
 */
function rowFillOf(ctx: Context, row: string): { key: string; answer: Scalar; literal: string } | undefined {
  const prefix = row.replaceAll("[0]", "[]");
  for (const [id, path] of ctx.dataPaths) {
    const node = ctx.nodes.get(id);
    const key = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    if (node === undefined || key === "" || key.includes("[]") || node.rules !== undefined) {
      continue;
    }
    const configuration = node.configuration as Record<string, unknown> | undefined;
    if (configuration?.readOnly === true || configuration?.disabled === true) {
      continue;
    }
    const answer = sampleAnswer(node);
    if (answer !== undefined && answer !== "") {
      return { key, answer, literal: testsLiteral(answer) as string };
    }
  }
  return undefined;
}

/**
 * The row-limit scenarios. A grid opens with its `initialRows`, so each case first brings the row
 * count to the one it is about (adding, or removing the first row) and says so with `expect rows
 * of`, which also fails readably when the form opens with a different number. A grid's minimum
 * counts only the rows that hold an answer, so a case the grid passes then answers one cell in
 * every row ({@link rowFillOf}). A form refuses an add past its maximum, so the over-the-limit
 * case of `max-rows` cannot be written (a test has no statement for a refused add): only the case
 * at the limit is, and the note says why.
 */
function rowEntries(
  rule: LogicRule,
  expression: Expression | undefined,
  ctx: Context
): { entries: Entry[]; notes: string[] } {
  const isMin = rule.kind === "min-rows";
  const target = targetName(rule, ctx);
  const placed = pathOf(ctx, rule.target.id);
  const opens = initialRowsOf(ctx, ctx.dataPaths.get(rule.target.id) ?? rule.target.id);
  const rows = cut(rule.formula);
  const base = isMin ? "tests.scaffold.name.minRows" : "tests.scaffold.name.maxRows";
  const code = isMin ? "rows.min" : "rows.max";
  const setup = emptyLines();
  let limit =
    expression !== undefined &&
    expression.kind === "literal" &&
    typeof expression.value === "number" &&
    Number.isInteger(expression.value) &&
    expression.value >= 0
      ? expression.value
      : undefined;
  let pick = false;
  if (limit === undefined && expression !== undefined && expression.kind === "path") {
    // A limit that is one number answer: give it a value, and the limit is that value.
    const node = ctx.nodes.get(expression.path);
    if (settable(node) && node.type === "number") {
      const read = pathOf(ctx, expression.path);
      addRows(setup, read.rows);
      setup.sets.push(`set ${read.path} = 1`);
      limit = 1;
    }
  }
  const fill = rowFillOf(ctx, `${placed.path}[0].`);
  const make = (count: number, fails: boolean): Entry => {
    const lines: Lines = {
      ...emptyLines(),
      rows: [...setup.rows, ...placed.rows.filter((row) => !setup.rows.includes(row))],
      sets: [...setup.sets]
    };
    if (pick) {
      lines.sets.push(
        `# ${builderText("tests.scaffold.pick.rows", { formula: oneLine(rule.formula).replace(/"/g, "'") }, ctx.text)}`
      );
      lines.picks = true;
    }
    for (let at = opens; at < count; at += 1) {
      lines.steps.push(`add row to ${placed.path}`);
    }
    for (let at = count; at < opens; at += 1) {
      lines.steps.push(`remove row 0 of ${placed.path}`);
    }
    if (!fails && count > 0) {
      // A row left empty is no row toward a grid's minimum, so a case the grid passes gives
      // every row an answer; where no cell takes one the scaffold can write, the author does.
      if (fill !== undefined) {
        for (let at = 0; at < count; at += 1) {
          lines.steps.push(`set ${placed.path}[${at}].${fill.key} = ${fill.literal}`);
        }
      } else {
        lines.steps.push(`# ${builderText("tests.scaffold.pick.fill", undefined, ctx.text)}`);
        lines.picks = true;
      }
    }
    lines.steps.push(
      `expect rows of ${placed.path} = ${count}`,
      "check",
      fails ? `expect error on ${placed.path}: ${code}` : `expect no error on ${placed.path}`
    );
    const name = builderText(
      `${base}.${fails ? "fails" : "holds"}` as "tests.scaffold.name.minRows.fails",
      { target, rows },
      ctx.text
    );
    return { name, source: sourceOf(name, lines, ctx, true), picks: lines.picks };
  };
  const entries: Entry[] = [];
  const notes: string[] = [];
  if (limit === undefined) {
    // A limit worked out from the answers: for a minimum, the case with no rows is still the one to write.
    if (isMin) {
      pick = true;
      entries.push(make(0, true));
    }
    return { entries, notes };
  }
  if (limit <= MAX_ROW_LINES) {
    entries.push(make(limit, false));
  } else {
    notes.push(builderText("tests.scaffold.note.rows", undefined, ctx.text));
  }
  if (isMin) {
    if (limit > 0) {
      entries.push(make(0, true));
    }
  } else {
    notes.push(builderText("tests.scaffold.note.maxRows", undefined, ctx.text));
  }
  return { entries, notes };
}

/** The pages of a journey from its first to `pageId`, in the order the journey declares them. */
function pagesThrough(journeyId: string, pageId: string, ctx: Context): string[] {
  const journey = readJourneys(ctx.definition).find((entry) => entry.id === journeyId);
  const pages = journey?.pages.map((page) => page.id) ?? [pageId];
  const at = pages.indexOf(pageId);
  return at < 0 ? [pageId] : pages.slice(0, at + 1);
}

/**
 * The pages the journey takes for the answers a scenario sets: the real forward walk
 * (`journeyPath`) over those answers, every component counted visible. Used to write the exact
 * `expect path` a route's scenario can stand on; `undefined` when the walk cannot be made.
 */
function predictedPath(journeyId: string, lines: Lines, ctx: Context): string[] | undefined {
  try {
    // The walk reads trees, not formula text: compile the definition's journeys the way every runtime does first.
    const compiled = kernelCompileDefinition(
      ctx.root,
      ctx.definition.journey,
      undefined,
      kernelParseFormula,
      ctx.signatures
    );
    const journey = readJourneys({ journey: compiled.definition.journey }).find((entry) => entry.id === journeyId);
    if (journey === undefined) {
      return undefined;
    }
    const trace = journeyPath(journey, {
      values: { ...lines.values },
      ownership: journeyOwnership(ctx.root, journey),
      evaluate: (expression, values) =>
        evaluateExpression(expression, { values, hostContext: { ...lines.host }, today: SCAFFOLD_DAY })
    });
    return trace.pages;
  } catch {
    return undefined;
  }
}

function routeEntries(rule: LogicRule, expression: Expression | undefined, ctx: Context): Entry[] {
  if (rule.source.mode !== "journeys") {
    return [];
  }
  const { journeyId, pageId } = rule.source;
  const lines = conditionLines(rule, expression, true, ctx);
  lines.givens.unshift(`given journey = ${journeyId}`);
  const through = pagesThrough(journeyId, pageId, ctx);
  const predicted = lines.picks ? undefined : predictedPath(journeyId, lines, ctx);
  const ends = rule.target.type === "journey-end";
  if (ends) {
    // The end of a journey is no page: the path runs through the route's page and off the end.
    const taken = predicted !== undefined && predicted[predicted.length - 1] === pageId ? predicted : through;
    lines.steps.push(`expect path = (${taken.join(", ")})`, "expect path ends");
  } else {
    if (through.length > 1) {
      lines.steps.push(`go to ${pageId}`);
    }
    lines.steps.push("continue", `expect page = ${rule.target.id}`);
    // The whole path, when the walk over the chosen answers goes from this page to the target:
    // it is the statement a route is pinned by, and it reads the same answers the route does.
    const at = predicted?.indexOf(pageId) ?? -1;
    if (predicted !== undefined && at >= 0 && predicted[at + 1] === rule.target.id) {
      lines.steps.push(`expect path = (${predicted.join(", ")})`);
    }
  }
  const name = builderText(
    "tests.scaffold.name.route",
    {
      from: ctx.naming.pageLabelOf(pageId) ?? pageId,
      target: targetName(rule, ctx),
      condition: wordedCondition(expression, ctx)
    },
    ctx.text
  );
  return [{ name, source: sourceOf(name, lines, ctx, false), picks: lines.picks }];
}

function layoutEntries(rule: LogicRule, expression: Expression | undefined, ctx: Context): Entry[] {
  const lines = conditionLines(rule, expression, true, ctx);
  lines.steps.push(`expect layout = ${rule.target.id}`);
  const name = builderText(
    "tests.scaffold.name.pdfLayout",
    { target: targetName(rule, ctx), condition: wordedCondition(expression, ctx) },
    ctx.text
  );
  return [{ name, source: sourceOf(name, lines, ctx, true), picks: lines.picks }];
}

// --- the entry point -----------------------------------------------------------------------------

/**
 * The scenarios that pin `rule`, as whole `test "..."` blocks the panel appends to the form's
 * tests in one step. `entries` is empty (with a `note`) for a kind the language cannot read.
 * `text` is the builder's catalog options, so the names follow the builder's locale.
 */
export function scaffoldTestsForRule(
  rule: LogicRule,
  root: ComponentNode,
  definition: FormDefinition,
  naming: TestsNaming,
  signatures: readonly FormulaFunctionSignature[],
  text?: BuilderTextOptions
): TestsScaffold {
  if (!scaffoldableKinds.includes(rule.kind)) {
    return { entries: [], note: builderText("tests.scaffold.note.unsupported", undefined, text) };
  }
  const nodes = nodeIndex(withBaseTypes(root, definition.kinds));
  const collections = buildRowCollections(root);
  const collection = rule.source.mode === "form" ? collections.get(rule.target.id) : undefined;
  const cells = new Map<string, string>();
  if (collection !== undefined) {
    for (const [id, key] of buildRowKeys(root)) {
      // A fieldset has a key too, but `row.` reads the answer stored there.
      if (collections.get(id) === collection && !cells.has(key) && holdsData(nodes.get(id) as ComponentNode)) {
        cells.set(key, id);
      }
    }
  }
  const ctx: Context = {
    root,
    definition,
    naming,
    signatures: signatures.slice(),
    text,
    nodes,
    cells,
    dataPaths: buildDataPaths(root),
    hideable: new Set(
      collectNodes(root)
        .filter((node) => node.rules?.visibleWhen !== undefined)
        .flatMap((node) => collectNodes(node).map(({ id }) => id))
    ),
    hasJourneys: readJourneys(definition).length > 0
  };
  const expression = expressionOf(rule, ctx);
  let made: Entry[];
  const notes: string[] = [];
  switch (rule.kind) {
    case "show":
    case "hide":
    case "show-step":
    case "hide-step":
    case "require":
    case "enable":
    case "readonly":
      made = stateEntries(rule, expression, ctx);
      break;
    case "validate":
      made = validateEntries(rule, expression, ctx);
      break;
    case "calculate":
      made = calculateEntries(rule, expression, ctx);
      break;
    case "min-rows":
    case "max-rows": {
      const rows = rowEntries(rule, expression, ctx);
      made = rows.entries;
      notes.push(...rows.notes);
      break;
    }
    case "route":
      made = routeEntries(rule, expression, ctx);
      break;
    case "pdf-layout":
      made = layoutEntries(rule, expression, ctx);
      break;
    default:
      made = [];
  }
  // A source that does not parse as exactly one scenario is not offered (see the header).
  const parsable = made.filter((entry) => {
    const parsed = kernelParseFormTests(entry.source, ctx.signatures);
    return parsed.problems.length === 0 && parsed.scenarios.length === 1;
  });
  if (parsable.some((entry) => entry.picks)) {
    notes.push(builderText("tests.scaffold.note.pick", undefined, text));
  }
  if (rule.kind === "route" && parsable.length > 0) {
    // Continue leaves a page only when its answers are valid, which a scaffold cannot know.
    notes.push(builderText("tests.scaffold.note.route", undefined, text));
  }
  if (parsable.length === 0) {
    notes.push(builderText("tests.scaffold.note.unsupported", undefined, text));
  }
  return {
    entries: parsable.map((entry) => ({ name: entry.name, source: entry.source })),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {})
  };
}
