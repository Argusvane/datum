/**
 * The references the form's test scenarios hold, read with the test language's parser so a name
 * inside a string or a comment is never one. Each scenario entry is parsed alone; one that does
 * not parse has none (its spans are not trustworthy). In entry order, and within an entry in the
 * order the parser recorded them, the `pluck` keys and the languages after the scenario's other
 * names.
 *
 * - A `path`, `collection` or `rowKey` name is a value path, a collection or a row key; the row
 *   key carries the collection its line names, as written.
 * - A `path` read on an `expect <formula>` line is no value path: the formula reads a component
 *   by its whole id (`test-formula-read`), and the key of a `pluck(<section>, "<key>")` there is
 *   a row key of the section (`test-pluck`).
 * - A `page` name is a journey page, except the exit of `expect path ends at <exit>`, which is the
 *   journey's own and is left out; a `journey` name is a journey.
 * - `given locale = "<code>"` names a language, the code's span inside its quotes.
 *
 * The test language's parser is in the builder's core: the Tests chunk renames through this
 * collector, and a delete lists the scenarios that read what it takes (`dependents.ts`).
 */
import type { FormulaFunctionSignature } from "../../core/expressions/formula-types.js";
import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";
import { kernelParseFormTests } from "../../core/form-tests/form-test-parse.js";
import { readFormTests } from "../../core/form-tests/form-test-read.js";
import type { FormTestConfiguration, FormTestScenario } from "../../core/form-tests/form-test-types.js";
import { pluckCallsOf } from "../formula/rename.js";
import type { Reference, ReferenceSite } from "./reference-types.js";

/** A `given locale = "<value>"` statement: the value is a quoted string, in either kind of quote. */
const GIVEN_LOCALE = /^(\s*given\s+locale\s*=\s*)(?:"([^"\n]*)"|'([^'\n]*)')/i;

/** The lines of a scenario's steps of one kind. */
function linesOf(
  scenario: FormTestScenario,
  kind: string,
  also: (step: FormTestScenario["steps"][number]) => boolean = () => true
): Set<number> {
  const lines = new Set<number>();
  for (const step of scenario.steps) {
    if (step.kind === kind && also(step)) {
      lines.add(step.line);
    }
  }
  return lines;
}

/**
 * Every reference of the `tests` block, appended to `out`. `signatures` are the formula functions
 * the form's plugins add (the built-ins are always known).
 */
export function collectTestReferences(
  tests: FormTestConfiguration | undefined,
  signatures: readonly FormulaFunctionSignature[] = [],
  out: Reference[] = []
): Reference[] {
  if (tests === undefined) {
    return out;
  }
  const known = [...formulaFunctionSignatures(), ...signatures];
  readFormTests({ tests }).forEach((entry, index) => {
    const source = entry.source;
    const parsed = kernelParseFormTests(source, known);
    if (parsed.problems.length > 0) {
      return;
    }
    for (const scenario of parsed.scenarios) {
      const given = scenario.givens.find((entry) => entry.kind === "given" && entry.key === "journey");
      const scenarioSite = {
        index,
        id: entry.id,
        ...(given !== undefined && given.kind === "given" && given.key === "journey" ? { journey: given.value } : {}),
        name: scenario.name
      };
      const statements = new Map<number, string>();
      for (const step of scenario.steps) {
        statements.set(step.line, step.kind);
      }
      const site = (
        span: { line: number; start: number; end: number },
        extra: Partial<ReferenceSite> = {}
      ): ReferenceSite => ({
        document: "tests",
        path: ["scenarios", index, "source"],
        scenario: scenarioSite,
        span: { line: span.line, start: span.start, end: span.end },
        ...(statements.has(span.line) ? { statement: statements.get(span.line)! } : {}),
        ...extra
      });
      const formulas = linesOf(scenario, "expectFormula");
      const exits = linesOf(
        scenario,
        "expectPathEnd",
        (step) => step.kind === "expectPathEnd" && step.exit !== undefined
      );
      const collectionOfLine = new Map<number, string>();
      for (const ref of scenario.refs) {
        if (ref.kind === "collection") {
          collectionOfLine.set(ref.span.line, source.slice(ref.span.start, ref.span.end));
        }
      }
      for (const ref of scenario.refs) {
        const text = source.slice(ref.span.start, ref.span.end);
        switch (ref.kind) {
          case "path":
            out.push(
              formulas.has(ref.span.line)
                ? { kind: "test-formula-read", site: site(ref.span), target: { type: "component", id: text } }
                : { kind: "test-path", site: site(ref.span), target: { type: "value-path", path: text } }
            );
            break;
          case "collection":
            out.push({ kind: "test-collection", site: site(ref.span), target: { type: "value-path", path: text } });
            break;
          case "rowKey": {
            const collection = collectionOfLine.get(ref.span.line);
            out.push({
              kind: "test-row-key",
              site: site(ref.span),
              target: { type: "row-key", key: text, ...(collection !== undefined ? { collection } : {}) }
            });
            break;
          }
          case "page":
            if (!exits.has(ref.span.line)) {
              out.push({ kind: "test-page", site: site(ref.span), target: { type: "page", id: text } });
            }
            break;
          case "journey":
            out.push({ kind: "test-journey", site: site(ref.span), target: { type: "journey", id: text } });
            break;
          default:
            break;
        }
      }
      for (const step of scenario.steps) {
        if (step.kind !== "expectFormula") {
          continue;
        }
        const at = formulaOffset(source, step.line, step.formula);
        if (at === undefined) {
          continue;
        }
        for (const call of pluckCallsOf(step.formula, known)) {
          out.push({
            kind: "test-pluck",
            site: site({ line: step.line, start: at + call.start, end: at + call.end }),
            target: { type: "row-key", key: call.key, collection: call.section }
          });
        }
      }
      for (const given of scenario.givens) {
        if (given.kind !== "given" || given.key !== "locale") {
          continue;
        }
        const span = localeSpan(source, given.line, given.value);
        if (span !== undefined) {
          out.push({ kind: "test-locale", site: site(span), target: { type: "locale", code: given.value } });
        }
      }
    }
  });
  return out;
}

/**
 * Where line `line` (1-based) of `source` starts and ends (before its break), with the line breaks
 * the tests parser reads: `\r\n`, `\n` and a lone `\r`. `undefined` past the last line.
 */
function lineBounds(source: string, line: number): { start: number; end: number } | undefined {
  const breaks = /\r\n|\r|\n/g;
  let start = 0;
  for (let at = 1; at < line; at += 1) {
    const found = breaks.exec(source);
    if (!found) {
      return undefined;
    }
    start = found.index + found[0].length;
  }
  breaks.lastIndex = start;
  const next = breaks.exec(source);
  return { start, end: next ? next.index : source.length };
}

/** Where on its own line (1-based `line`) of `source` an `expect <formula>` step's formula starts; `undefined` when it is not found there. */
export function formulaOffset(source: string, line: number, formula: string): number | undefined {
  const bounds = lineBounds(source, line);
  const at = bounds === undefined ? -1 : source.indexOf(formula, bounds.start);
  return bounds === undefined || at < 0 || at + formula.length > bounds.end ? undefined : at;
}

/** The span of a `given locale` statement's code on its line, inside its quotes; `undefined` when the line does not spell it so. */
function localeSpan(
  source: string,
  line: number,
  code: string
): { line: number; start: number; end: number } | undefined {
  const bounds = lineBounds(source, line);
  const match = bounds === undefined ? null : GIVEN_LOCALE.exec(source.slice(bounds.start, bounds.end));
  if (!bounds || !match || (match[2] ?? match[3]) !== code) {
    return undefined;
  }
  const start = bounds.start + match[1]!.length + 1;
  return { line, start, end: start + code.length };
}
