import { kernelRuleExpression } from "../expressions/compile.js";
import { isEvaluableExpression } from "../expressions/condition-shape.js";
import type { Expression } from "../expressions/expression.js";
import { kernelParseFormula } from "../expressions/formula.js";
import { FORMULA_FUNCTION_TABLE, formulaFunctionSignatures } from "../expressions/function-table.js";
import type { ComponentNode } from "../schema/types.js";
import { kernelReadFlag } from "../state/semantic-state.js";

/**
 * How the journey diagnostics read a definition: a rule or a condition as the evaluator runs it,
 * a text, a list of ids in words, and the form's tree indexed once.
 */

/** What each built-in function comes to, by name, as the function table says. */
export const FUNCTION_RETURNS: ReadonlyMap<string, string> = new Map(
  FORMULA_FUNCTION_TABLE.map((row) => [row.name, row.returns])
);
/** The built-ins' arities, for the parser; read only. */
export const FORMULA_SIGNATURES = formulaFunctionSignatures();

/**
 * The tree a rule or a condition stands for (a formula string, the object form, or a compiled
 * copy's tree), or `undefined` when there is none the evaluator can run: a formula that does not
 * parse reads as no rule, as it does at run time.
 */
export function ruleOf(source: unknown): Expression | undefined {
  const expression = kernelRuleExpression(source, kernelParseFormula, FORMULA_SIGNATURES);
  return expression !== undefined && isEvaluableExpression(expression) ? expression : undefined;
}

/**
 * Whether a text has any words in it. A definition text is a plain string in the form's default
 * language; a translation never stands in for a missing default, so only the
 * string counts.
 */
export function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** The label a node's configuration gives it, as written. */
export function labelOf(node: { configuration?: unknown } | undefined): unknown {
  const configuration = node?.configuration;
  return configuration && typeof configuration === "object" && !Array.isArray(configuration)
    ? (configuration as Record<string, unknown>).label
    : undefined;
}

/** Ids in quotes, joined by commas and a last "and". */
export function quotedList(ids: readonly string[]): string {
  const quoted = ids.map((id) => `"${id}"`);
  if (quoted.length <= 1) {
    return quoted.join("");
  }
  return `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

/** The tree, indexed once. */
export interface TreeIndex {
  root: ComponentNode;
  order: ComponentNode[];
  nodeById: Map<string, ComponentNode>;
  parentOf: Map<string, string>;
}

export function indexTree(root: ComponentNode): TreeIndex {
  const order: ComponentNode[] = [];
  const nodeById = new Map<string, ComponentNode>();
  const parentOf = new Map<string, string>();
  const walk = (node: ComponentNode): void => {
    order.push(node);
    nodeById.set(node.id, node);
    for (const group of Object.values<ComponentNode[] | null | undefined>(node.children ?? {})) {
      for (const child of group ?? []) {
        parentOf.set(child.id, node.id);
        walk(child);
      }
    }
  };
  walk(root);
  return { root, order, nodeById, parentOf };
}

/** The components holding `componentId`, nearest first. */
export function ancestorsOf(index: TreeIndex, componentId: string): ComponentNode[] {
  const out: ComponentNode[] = [];
  let parent = index.parentOf.get(componentId);
  while (parent !== undefined) {
    const node = index.nodeById.get(parent);
    if (node) {
      out.push(node);
    }
    parent = index.parentOf.get(parent);
  }
  return out;
}

/** Whether a form component may be hidden by its own configuration or rules, or an ancestor's. */
export function chainMayBeHidden(index: TreeIndex, componentId: string): boolean {
  const chain = [index.nodeById.get(componentId), ...ancestorsOf(index, componentId)];
  return chain.some(
    (node) =>
      node !== undefined && (kernelReadFlag(node.configuration, "hidden") || node.rules?.visibleWhen !== undefined)
  );
}

/**
 * Whether a form component is always hidden: it or an ancestor is hidden by its configuration
 * with no rule to show it (the runtime starts from `hidden`, and only `visibleWhen` overrides it).
 */
export function chainAlwaysHidden(index: TreeIndex, componentId: string): boolean {
  const chain = [index.nodeById.get(componentId), ...ancestorsOf(index, componentId)];
  return chain.some(
    (node) =>
      node !== undefined && kernelReadFlag(node.configuration, "hidden") && node.rules?.visibleWhen === undefined
  );
}
