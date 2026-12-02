import type { FormulaFunctionContribution } from "../../core/schema/contracts.js";
import { canonicalJson } from "../../core/util/values.js";

export interface FormulaFunctionVector {
  args: unknown[];
  expected: unknown;
}

export interface FormulaFunctionParityMismatch {
  index: number;
  args: unknown[];
  expected: unknown;
  inProcess: unknown;
  sandbox: unknown;
}

export interface FormulaFunctionParityReport {
  checked: number;
  mismatches: FormulaFunctionParityMismatch[];
}

/**
 * Runs a sandbox-side call of the function: given its name and the arguments, returns what
 * the sandbox's evaluator produced. The host that owns a QuickJS program supplies it, so
 * this module never reaches the sandbox itself.
 */
export type FormulaFunctionSandboxRunner = (name: string, args: unknown[]) => unknown | Promise<unknown>;

/**
 * Checks that a plugin formula function answers each vector the same in process and in the
 * sandbox, and answers what the vector expects. A mismatch lists both results.
 */
export async function formulaFunctionParity(
  contribution: FormulaFunctionContribution,
  vectors: FormulaFunctionVector[],
  runSandbox: FormulaFunctionSandboxRunner
): Promise<FormulaFunctionParityReport> {
  const mismatches: FormulaFunctionParityMismatch[] = [];
  for (const [index, vector] of vectors.entries()) {
    const inProcess = contribution.evaluate(structuredClone(vector.args));
    const sandbox = await runSandbox(contribution.name, structuredClone(vector.args));
    const want = canonicalJson(vector.expected);
    if (canonicalJson(inProcess) !== want || canonicalJson(sandbox) !== want) {
      mismatches.push({ index, args: vector.args, expected: vector.expected, inProcess, sandbox });
    }
  }
  return { checked: vectors.length, mismatches };
}
