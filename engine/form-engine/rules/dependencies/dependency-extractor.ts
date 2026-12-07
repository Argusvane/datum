import type { Expression } from "../../core/expressions/expression.js";
import { kernelExprReadPaths } from "../evaluator/evaluator.js";

/**
 * Collects every path referenced by an expression. Scope prefixes are preserved
 * (`row.x`, `ancestor.y`, `component`, `host.z`) so callers can distinguish form-scoped
 * dependencies from contextual ones. The set is in reading order. The walk is the kernel's
 * (`kernelExprReadPaths`: every branch, taken or not, with an explicit stack), so the browser's
 * dependency graph and a server recomputing a calculation list the same reads.
 */
export function extractDependencies(expression: Expression): Set<string> {
  return new Set(kernelExprReadPaths(expression));
}
