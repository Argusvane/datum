import type { FormulaFunctionSignature } from "../expressions/formula-types.js";
import { kernelParseFormTests } from "./form-test-parse.js";
import type { FormTestProblem, FormTestScenario } from "./form-test-types.js";

/** A stored entry read alone: its one scenario, or the problems that say why it cannot run. */
export interface ParsedFormTestEntry {
  scenario?: FormTestScenario;
  problems: FormTestProblem[];
}

/**
 * Reads the source of one stored test. An entry is one `test` block: a source that parses to
 * nothing (empty, or comments alone) misses its name, and a second header is a statement outside
 * any test of its own. The validation program's `test` op holds a stored entry to the same rule.
 */
export function parseFormTestEntry(
  source: string,
  signatures: readonly FormulaFunctionSignature[]
): ParsedFormTestEntry {
  const parsed = kernelParseFormTests(source, signatures);
  const problems = [...parsed.problems];
  if (parsed.scenarios.length === 0 && problems.length === 0) {
    problems.push({ code: "expectedName", line: 1, start: 0, end: 0 });
  }
  const second = parsed.scenarios[1];
  if (second !== undefined) {
    problems.push({ code: "stepOutsideTest", line: second.line, start: second.span.start, end: second.nameSpan.end });
  }
  const scenario = parsed.scenarios[0];
  return scenario !== undefined && problems.length === 0 ? { scenario, problems } : { problems };
}
