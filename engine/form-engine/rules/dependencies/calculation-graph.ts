import type { Expression } from "../../core/expressions/expression.js";
import type { ComponentNode } from "../../core/schema/types.js";
import {
  kernelFoldRowFieldIds,
  kernelOwn,
  kernelRecord,
  kernelRowReadShape
} from "../../core/state/submittable-fold.js";
import { kernelExprReadPaths } from "../evaluator/evaluator.js";
import { kernelCalculationSectionInputs } from "./calculation-cycle.js";
import { DependencyGraph } from "./dependency-graph.js";

/**
 * A form's calculations as the static cycle check reads them: what the browser's orchestrator
 * hands over when a form is opened, and the builder's Logic view when it names a loop to the
 * author, so the two read one form one way.
 */
export interface CalculationSources {
  /** Every node of the form, in document order. */
  nodes: readonly ComponentNode[];
  /** The tree a node's calculation holds for this side; `undefined` when it has none, or none that runs here. */
  ruleOf: (node: ComponentNode, key: "value" | "defaultValue") => Expression | undefined;
  /** The fields of the sections' entries (`kernelRowFields`). */
  rowFields: Record<string, { collection: string; suffix: string }>;
  /** Collection path -> the section whose entries live there (`kernelCollectionOwners`). */
  collectionOwners: Record<string, string>;
}

/**
 * Records in `graph` the calculations a calculation reads in a way `DependencyGraph.registerRule`
 * does not see, for `findCalculationCycle` alone. A calculation here is a `value` rule and a
 * `defaultValue` rule alike: a starting answer that feeds itself, directly or through other rules,
 * is a loop as a worked-out value that does.
 *
 * - a cell of a section's entries that reads another cell of its own row (`row.qty`) reads that
 *   cell's calculation: a loop among a row's calculations is a cycle, as one among the form's is;
 * - a calculation that reads a column of a section (`sum(pluck(lines, "n"))`,
 *   `kernelCalculationColumnShapes`) reads that column's calculation, and no other of the
 *   entries': a total over one column that a cell of another column reads back (a line's share
 *   of the total) settles, and is no cycle;
 * - a calculation that reads a section whole in a way that may read any of its columns (a
 *   function, a built-in or a plugin's, handed its rows or one of its entries, a `pluck` whose key
 *   is worked out, an answer that is the rows or an entry, `kernelCalculationWholeSections`) reads
 *   the calculation of every cell of its entries; `count`, `len` and `empty` of the rows read how
 *   many there are, and no cell.
 *
 * The kernel names all of them the same way (`kernelCalculationLoop`).
 */
export function registerCalculationInputs(graph: DependencyGraph, sources: CalculationSources): void {
  const fieldByShape = kernelFoldRowFieldIds(sources.rowFields);
  if (fieldByShape === undefined) {
    return;
  }
  /** Section id -> its collection path: where the column a read names keeps its cells. */
  const collections = kernelRecord() as Record<string, string>;
  for (const collection of Object.keys(sources.collectionOwners)) {
    collections[sources.collectionOwners[collection] as string] = collection;
  }
  /** Section id -> the fields of its entries: what a read of the section whole reads. */
  const cellsOf = kernelRecord() as Record<string, string[]>;
  for (const id of Object.keys(sources.rowFields)) {
    const section = kernelOwn(sources.collectionOwners, (sources.rowFields[id] as { collection: string }).collection);
    if (section !== undefined) {
      const cells = kernelOwn(cellsOf, section) ?? [];
      cells.push(id);
      cellsOf[section] = cells;
    }
  }
  for (const node of sources.nodes) {
    const rowField = kernelOwn(sources.rowFields, node.id);
    for (const key of ["value", "defaultValue"] as const) {
      const rule = sources.ruleOf(node, key);
      if (!rule) {
        continue;
      }
      if (rowField !== undefined) {
        for (const read of kernelExprReadPaths(rule)) {
          const shape = kernelRowReadShape(rowField.collection, read);
          const input = shape !== undefined ? kernelOwn(fieldByShape, shape) : undefined;
          if (input !== undefined) {
            graph.registerCalculationInput(node.id, input);
          }
        }
      }
      for (const input of kernelCalculationSectionInputs(rule, collections, fieldByShape, cellsOf)) {
        graph.registerCalculationInput(node.id, input);
      }
    }
  }
}

/**
 * The calculations of a form and what each reads, as the browser's orchestrator registers them
 * when the form is opened: each `value` and `defaultValue` rule, then
 * {@link registerCalculationInputs}. Its `findCalculationCycle()` is the check a form is refused
 * by before it runs.
 */
export function calculationGraph(sources: CalculationSources): DependencyGraph {
  const graph = new DependencyGraph();
  for (const node of sources.nodes) {
    const value = sources.ruleOf(node, "value");
    if (value) {
      graph.registerRule(node.id, value, true);
    }
    const defaultValue = sources.ruleOf(node, "defaultValue");
    if (defaultValue) {
      graph.registerRule(node.id, defaultValue, true);
    }
  }
  registerCalculationInputs(graph, sources);
  return graph;
}
