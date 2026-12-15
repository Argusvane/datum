/**
 * The rule the Logic editor works on: a copy of the stored rule (or a blank new one), written by
 * Apply. What it serializes to (for "Not applied"), the text it stores and the text a rule opens with.
 */
import type { Expression, RunScope } from "../../core/expressions/expression.js";
import type { HiddenValueBehavior } from "../../core/state/effective-state.js";
import { printFormula } from "../formula/feel-print.js";
import { NEGATED_KINDS } from "./logic-rule-kinds.js";
import type { LogicRule, LogicRuleKind } from "./logic-types.js";

/**
 * A Go to rule's own parts (kind `route`): the journey and the step it leaves, by page id, and
 * where it goes (a page id of the journey, or `$end`). `openedTo` is where it went when opened;
 * `routeIndex` its written position once it is saved, which is how the host names it.
 */
export interface WorkingRoute {
  journeyId: string;
  pageId: string;
  to: string;
  openedTo: string;
  routeIndex: number | undefined;
}

/** The rule the editor is working on: a copy, written by Apply. */
export interface Working {
  /** The rule's id when it exists; a new rule has none until applied. */
  ruleId: string | undefined;
  kind: LogicRuleKind;
  componentId: string | undefined;
  ruleKey: string;
  /** The formula as typed. For a hide rule: the condition inside the `not(…)` the rule stores. */
  text: string;
  run: RunScope;
  /** The text and run scope as opened: a rule neither has changed is not written back (a tree stays a tree). */
  openedText: string;
  openedRun: RunScope;
  hidden: HiddenValueBehavior;
  /** For a show rule: printed from the live form with a note while hidden (`print.show: "always"`). */
  paper: boolean;
  /**
   * For a validate rule: the source text of the field's `messages.rule` as typed, and
   * as opened. Written only when it changed, into the stored text's `default`, its translations kept.
   */
  message: string;
  openedMessage: string;
  /** The copy as it was opened, for "Not applied". */
  baseline: string;
  /** For a Go to rule: where it leaves and goes (the journey's own controller is written, never the form's). */
  route?: WorkingRoute | undefined;
}

/** The copy as one string: two copies that serialize alike are the same rule as far as Apply is concerned. */
export function serializeWorking(working: Working): string {
  return JSON.stringify([
    working.kind,
    working.componentId ?? null,
    working.text.trim(),
    working.run,
    working.hidden,
    working.paper,
    working.message.trim(),
    working.route ? [working.route.journeyId, working.route.pageId, working.route.to] : null
  ]);
}

/** What the rule stores for the text in the box: the text, inside `not(…)` for a hide rule. */
export function storedTextOf(working: Working): string {
  const text = working.text.trim();
  if (text === "") {
    return "";
  }
  return NEGATED_KINDS.has(working.kind) ? `not(${text})` : text;
}

/** The text the box opens for a rule: its formula, or for a hide rule the condition inside its `not(…)`. */
export function openedTextOf(rule: LogicRule): string {
  return NEGATED_KINDS.has(rule.kind) ? innerOfNot(rule) : rule.formula;
}

/**
 * The condition inside a hide rule's `not(…)`: the stored text with its outer `not(` and `)`
 * taken off when the text is exactly that shape, else the inner tree printed with ids.
 */
function innerOfNot(rule: LogicRule): string {
  const text = rule.formula.trim();
  const match = /^not\s*\(([\s\S]*)\)$/.exec(text);
  if (match && balanced(match[1] as string)) {
    return (match[1] as string).trim();
  }
  const expression = rule.expression;
  if (expression !== undefined && expression.kind === "unary") {
    return printFormula(expression.operand);
  }
  return text;
}

/**
 * Whether every parenthesis in `text` closes inside it (so `not(a) or not(b)` is not read as one
 * `not(…)`). A backslash in a quoted text escapes the character after it, as the parser reads
 * it, so `"say \"("` holds its bracket.
 */
function balanced(text: string): boolean {
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  for (const char of text) {
    if (quote !== undefined) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

/** The tree the box's text stands for (inside `not(…)` for a hide rule), or the parse problem. */
export type WorkingExpression = { ok: true; expression: Expression | undefined } | { ok: false; error: string };
