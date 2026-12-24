/**
 * Formulas for the builder tools: a rule's FEEL
 * text parsed with the host's signatures (plugins included, so an unknown function is an error),
 * worded from the builder's catalog; the names it reads checked against the form's fields
 * (`unknown-field`, a warning, never a refusal); and the editor's lint, only when the formula
 * editor's chunk is already on the page. No tool, read or write, ever fetches that chunk.
 *
 * A formula reads a field by its component id; a data key moves only where the answer is
 * stored. So a name that is a field's data path (`billing.street` for `billing_street`) is
 * `unknown-field` too, and its suggestion is the id that holds it.
 *
 * The parse is the kernel's (`kernelParseFormula`), the same one the inspector, the runtime and
 * the sandbox run, so a formula the agent is told parses is one the person's form runs.
 */
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import {
  kernelIsExpressionTree,
  kernelJsonTypeOf,
  kernelRiskGuardParser,
  kernelRiskyPatternMessage,
  kernelRuleShape
} from "../../core/expressions/compile.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import type {
  FormulaFunctionSignature,
  FormulaParseResult,
  FormulaPathRef
} from "../../core/expressions/formula-types.js";
import {
  formulaFieldsOf,
  isKnownFormulaPath,
  suggestFormulaField,
  type FormulaField
} from "../../builder/formula/formula-fields.js";
import { ruleText } from "../../builder/property-editor/rule-source.js";
import { builderText, formulaErrorText } from "../../builder/logic/builder-texts.js";
import { ToolRefusal } from "../tool-types.js";
import type { BuilderCallScope } from "./context.js";
import type { FormulaProblem, RuleKey } from "./types.js";

/** Ends every `formula-error` hint. */
export const FEEL_PRIMER =
  "FEEL: `and`/`or`/`not()`, `=` for equality (not `==`), strings in double quotes, field ids as bare names.";

/** The rule keys a tool offers, in the `ComponentRules` order: every key but `filter`, which has no effect. */
export const RULE_KEYS: readonly RuleKey[] = [
  "visibleWhen",
  "requiredWhen",
  "enabledWhen",
  "readonlyWhen",
  "validWhen",
  "value",
  "defaultValue",
  "minRows",
  "maxRows",
  "navigationGating"
];

/**
 * Whether `source`, sent for the rule `key`, asks for an option filter: nothing evaluates one, so no
 * tool writes it. `null` and blank text take a rule off; an object is a rule, even with a blank formula.
 */
export function asksForFilter(key: string, source: unknown): boolean {
  return (
    key === "filter" && source !== null && source !== undefined && !(typeof source === "string" && source.trim() === "")
  );
}

/** What a tool says to {@link asksForFilter}: the inspector's own words. */
export function filterText(scope: BuilderCallScope): string {
  return builderText("rules.note.filter", undefined, scope.words.options());
}

/** The keys a yes-or-no formula holds: the lint warns when one would not answer true or false. */
const CONDITION_KEYS: readonly string[] = [
  "visibleWhen",
  "requiredWhen",
  "enabledWhen",
  "readonlyWhen",
  "validWhen",
  "navigationGating",
  "filter"
];

/** Whether the rule `key` is a condition. */
export function isCondition(key: string): boolean {
  return CONDITION_KEYS.includes(key);
}

/** One rule as a tool hands it to the checker. */
export interface RuleRef {
  componentId?: string;
  /** The rule key (`visibleWhen`), without the `rules.` prefix. */
  key: string;
}

/** A rule's parse: the text and the names it reads, or the worded problem. */
export type RuleParse =
  | { ok: true; formula: string; blank: boolean; paths: FormulaPathRef[]; parsed: FormulaParseResult }
  | { ok: false; formula: string; problem: FormulaProblem };

/** What a batch adds to the form before it is written: its ids count as known names, and its data paths name the ids that hold them. */
export interface PendingNames {
  ids?: Iterable<string>;
  /** Data path to the id of the component that would be stored there. */
  paths?: ReadonlyMap<string, string>;
}

export interface FormulaChecker {
  /** Parses one stored rule (bare text or `{ formula, run }`); blank text parses (the rule goes); any other value (an expression tree among them) is a problem. */
  parseRule(scope: BuilderCallScope, rule: RuleRef & { source: unknown }): RuleParse;
  /** `unknownField` warnings for the names a parsed rule reads. */
  unknownFields(
    scope: BuilderCallScope,
    rule: RuleRef & { formula: string; paths: readonly FormulaPathRef[] },
    pending?: PendingNames
  ): FormulaProblem[];
  /** The editor's lint, or `undefined` when its chunk is not on the page (check_form then lists `lint` as skipped). */
  lintRule(
    scope: BuilderCallScope,
    rule: RuleRef & { formula: string; parsed: FormulaParseResult }
  ): FormulaProblem[] | undefined;
  /** The `formula-error` refusal over every failure a pass saw; `partial` adds set_properties' last sentence. */
  refusal(problems: readonly FormulaProblem[], options?: { partial?: boolean; extra?: string }): ToolRefusal;
}

/** The warning string a non-fatal formula problem becomes (code, colon, sentence). */
export function formulaWarning(problem: FormulaProblem): string {
  const where = `${problem.componentId !== undefined ? `${problem.componentId}.` : ""}${problem.propertyPath}`;
  if (problem.code === "unknownField") {
    const name = problem.formula.slice(problem.start, problem.end);
    return `unknown-field: ${where} reads ${name}, which is not a field.`;
  }
  return `lint: ${where} ${problem.message}`;
}

/** The spanless problem for a stored rule that is neither a formula nor the object form (an expression tree among them). */
function invalidShapeProblem(rule: RuleRef, source: unknown): FormulaProblem {
  const problem: FormulaProblem = {
    propertyPath: `rules.${rule.key}`,
    formula: "",
    code: "unexpected",
    message: `A ${rule.key} rule is a formula or an object with a formula; this one is ${kernelIsExpressionTree(source) || (typeof source === "object" && source !== null && kernelIsExpressionTree((source as { expression?: unknown }).expression)) ? "an expression tree" : kernelJsonTypeOf(source)}.`,
    start: 0,
    end: 0
  };
  if (rule.componentId !== undefined) {
    problem.componentId = rule.componentId;
  }
  return problem;
}

/** The form's names for formulas, once per call (the walk costs a pass over the tree). */
interface FormulaNames {
  /** The fields a formula may read, each by its component id. */
  fields: FormulaField[];
  /** Every component id. */
  ids: Set<string>;
  /** A field's data path, where it is not its id, to that id. */
  holders: Map<string, string>;
}

/** The fields a formula may read, once per call (the walk costs a pass over the tree). */
function fieldsOf(scope: BuilderCallScope): FormulaNames {
  const cached = scope.cache.get("formula-fields") as FormulaNames | undefined;
  if (cached !== undefined) {
    return cached;
  }
  const controller = scope.controller;
  const root = controller.snapshot();
  const fields = formulaFieldsOf(root, {
    locale: controller.currentLocale(),
    translations: controller.translations(),
    kinds: controller.definitionKinds(controller.openedKinds?.())
  });
  const holders = new Map<string, string>();
  for (const field of fields) {
    const path = controller.dataPathOf(field.path);
    if (path !== undefined && path !== field.path && !holders.has(path)) {
      holders.set(path, field.path);
    }
  }
  const ids = new Set<string>();
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    ids.add(node.id);
    for (const group of Object.values(node.children ?? {})) {
      stack.push(...group);
    }
  }
  const entry = { fields, ids, holders };
  scope.cache.set("formula-fields", entry);
  return entry;
}

/**
 * What a formula should have read for `path` when it, or a leading part of it
 * (`billing.street.line1`), is a field's data path rather than an id: the id that holds it, with
 * the rest of the path after it. The longest part wins, and an id at any length reads by id
 * (a name that is both an id and another field's data path is the id's). `undefined` when no
 * field is stored there.
 */
function holderOf(
  path: string,
  ids: ReadonlySet<string>,
  holders: ReadonlyMap<string, string>,
  pending: PendingNames | undefined,
  added: ReadonlySet<string>
): string | undefined {
  for (let at = path.length; at > 0; at -= 1) {
    if (at < path.length && path.charAt(at) !== "." && path.charAt(at) !== "[") {
      continue;
    }
    const lead = path.slice(0, at);
    if (ids.has(lead) || added.has(lead)) {
      return undefined;
    }
    const id = pending?.paths?.get(lead) ?? holders.get(lead);
    if (id !== undefined) {
      return id + path.slice(at);
    }
  }
  return undefined;
}

/** Whether `path` or one of its leading parts (`address` of `address.city`, `items` of `items[0]`) is in `known`. */
function knownByPrefix(path: string, known: ReadonlySet<string>): boolean {
  if (known.has(path)) {
    return true;
  }
  for (let at = 0; at < path.length; at += 1) {
    const ch = path.charAt(at);
    if ((ch === "." || ch === "[") && known.has(path.slice(0, at))) {
      return true;
    }
  }
  return false;
}

/** The checker over the host's signatures (read per parse: a plugin registered later counts). */
export function createFormulaChecker(signatures: () => readonly FormulaFunctionSignature[]): FormulaChecker {
  return {
    parseRule(scope, rule) {
      const text = ruleText(rule.source);
      if (text === undefined) {
        const shape = kernelRuleShape(rule.source);
        if (shape !== "absent") {
          // The compile drops a rule that is neither a formula nor the object form (an expression
          // tree among them) as `invalidRule`; a form loaded with one is not clean.
          return { ok: false, formula: "", problem: invalidShapeProblem(rule, rule.source) };
        }
        return {
          ok: true,
          formula: "",
          blank: rule.source === undefined || rule.source === null,
          paths: [],
          parsed: { ok: true, expression: undefined, paths: [] }
        };
      }
      // The same parser the compile runs: a literal pattern of a catastrophic shape does not parse.
      const parsed = kernelRiskGuardParser(kernelParseFormula, undefined)(text, [...signatures()]);
      if (!parsed.ok) {
        const problem: FormulaProblem = {
          propertyPath: `rules.${rule.key}`,
          formula: text,
          code: parsed.code,
          // The builder's own table has no sentence for a risky pattern (the formula editor's chunk does); the kernel's wording stands in.
          message:
            parsed.code === "pattern.risky"
              ? kernelRiskyPatternMessage(String(parsed.params.pattern ?? ""))
              : formulaErrorText(parsed.code, parsed.params, scope.words.options()),
          start: parsed.start,
          end: parsed.end
        };
        if (rule.componentId !== undefined) {
          problem.componentId = rule.componentId;
        }
        return { ok: false, formula: text, problem };
      }
      return { ok: true, formula: text, blank: text.trim() === "", paths: parsed.paths, parsed };
    },

    unknownFields(scope, rule, pending) {
      const { fields, ids, holders } = fieldsOf(scope);
      const added = new Set<string>(pending?.ids ?? []);
      const problems: FormulaProblem[] = [];
      const reported = new Set<string>();
      for (const ref of rule.paths) {
        const path = ref.path;
        if (path.startsWith("@") || isScopedExpressionPath(path)) {
          continue;
        }
        // A field's data path is not a name a formula reads, even where it starts with a
        // container's id (`billing.street` under `billing`): the id that holds it is.
        const holder = holderOf(path, ids, holders, pending, added);
        if (
          holder === undefined &&
          (isKnownFormulaPath(path, fields) || knownByPrefix(path, ids) || knownByPrefix(path, added))
        ) {
          continue;
        }
        const key = `${ref.start}:${ref.end}`;
        if (reported.has(key)) {
          continue;
        }
        reported.add(key);
        const suggestion = holder ?? suggestFormulaField(path, fields)?.path;
        let message = builderText("formula.unknownField", { name: path }, scope.words.options());
        const problem: FormulaProblem = {
          propertyPath: `rules.${rule.key}`,
          formula: rule.formula,
          code: "unknownField",
          message,
          start: ref.start,
          end: ref.end
        };
        if (suggestion !== undefined) {
          message += " " + builderText("formula.unknownField.hint", { suggestion }, scope.words.options());
          problem.message = message;
          problem.suggestion = suggestion;
        }
        if (rule.componentId !== undefined) {
          problem.componentId = rule.componentId;
        }
        problems.push(problem);
      }
      return problems;
    },

    lintRule(scope, rule) {
      const module = scope.ctx.host.formulaEditorLoaded?.();
      if (module === undefined) {
        return undefined;
      }
      if (rule.formula.trim() === "") {
        return [];
      }
      // riskyPatterns: no shell or controller code supplies it.
      const lints = module.lintFormula(
        rule.formula,
        module.scanFormula(rule.formula),
        rule.parsed,
        scope.words.options(),
        isCondition(rule.key),
        undefined
      );
      return lints.map((lint) => {
        const problem: FormulaProblem = {
          propertyPath: `rules.${rule.key}`,
          formula: rule.formula,
          code: "lint",
          message: lint.message,
          start: lint.start,
          end: lint.end
        };
        if (rule.componentId !== undefined) {
          problem.componentId = rule.componentId;
        }
        if (lint.suggestion !== undefined) {
          problem.suggestion = lint.suggestion;
        }
        return problem;
      });
    },

    refusal(problems, options = {}) {
      const count = problems.length;
      const first = problems[0];
      const message =
        count === 1 && first !== undefined
          ? `The formula for ${first.componentId !== undefined ? `${first.componentId}.` : ""}${first.propertyPath} did not parse; nothing was written.`
          : `${count} formulas did not parse; nothing was written.`;
      let hint = `Fix the formula at start..end; nothing was written. ${FEEL_PRIMER}`;
      if (options.partial === true) {
        hint += " Pass partial: true to write the edits that parse.";
      }
      if (options.extra !== undefined && options.extra !== "") {
        hint += ` ${options.extra}`;
      }
      return new ToolRefusal("formula-error", message, hint, { problems: problems.map((problem) => ({ ...problem })) });
    }
  };
}
