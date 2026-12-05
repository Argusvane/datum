/**
 * The requiredness and the per-entry states a PDF the server builds reads from the rules, as the
 * browser's runtime and the validation program read them through the shared fold
 * (`core/state/submittable-fold.ts`): each component's `requiredWhen` (`kernelFoldRequired`), and
 * the rules on a cell of a repeating section or a data grid read once per entry
 * (`kernelFoldRowPlan`, `kernelFoldRowStates`, `kernelFoldRowRequired`). A field required by its
 * rule is marked so, and a cell hidden in one row and shown in the next prints in the second row
 * only, wherever the PDF is made. The model reads the result through the `requiredByComponent`,
 * `rowStateOf` and `rowRequiredOf` inputs the browser fills from `FormRuntime.requiredMap`,
 * `rowState` and `rowRequired` ({@link pdfRuleStateInputs}).
 */
import type { ComponentNode } from "../../core/schema/types.js";
import type { EffectiveNodeState, SemanticNodeState } from "../../core/state/effective-state.js";
import {
  kernelCompiledRule,
  kernelFoldHoldsOwnAnswer,
  kernelFoldRequired,
  kernelFoldRowPlan,
  kernelFoldRowRequired,
  kernelFoldRowStates,
  kernelRecord,
  type KernelFoldRow
} from "../../core/state/submittable-fold.js";
import {
  buildCollectionOwners,
  buildRowCollections,
  buildRowKeys,
  collectionPathOf
} from "../../core/tree/data-scope.js";
import { evaluateExpression, type RuleEvaluationContext } from "../../rules/evaluator/evaluator.js";
import type { RenderModelContext } from "../core/component-model-types.js";

/**
 * What the rules say beyond the effective states, keyed as the fold's results are. `required`:
 * component id -> `configuration.required` or its `requiredWhen` holding (the fold's `required`).
 * `rows` and `rowRequired`: entry key prefix (`items[0]`) -> component id -> its state (or its
 * requiredness) in that entry (the fold's `rows` and `rowRequired`); a node or an entry not listed
 * takes its form-level reading.
 */
export interface PdfRuleStates {
  required?: Record<string, boolean>;
  rows?: Record<string, Record<string, EffectiveNodeState>>;
  rowRequired?: Record<string, Record<string, boolean>>;
}

export interface PdfRuleStatesInput {
  /** The compiled form tree (its rules trees), as the form-level states were read from. */
  root: ComponentNode;
  /** The answers as printed, keyed by value path: which entries exist and what `row.` reads. */
  values: Record<string, unknown>;
  /** The answers keyed by component id, each section's entries as a list under its id: what a rule's form-scoped paths read. */
  idValues: Record<string, unknown>;
  /** Each node's own form-level semantic state, by id: what an ancestor outside the entry folds in. */
  semantic: Record<string, SemanticNodeState>;
  /** A node's own semantic state in one entry (its `visibleWhen`, `enabledWhen`, `readonlyWhen` read with `row`). */
  resolve: (node: ComponentNode, row: KernelFoldRow) => SemanticNodeState;
  /** The rule context a node's `requiredWhen` is read with: form-scoped without `row`, in that entry with it. */
  ruleContext: (node: ComponentNode, row?: KernelFoldRow) => RuleEvaluationContext;
}

/**
 * The fields inside a repeating section (component id -> its innermost section's collection path
 * and where its answer sits within an entry), as the kernel's `kernelRowFields` lists them: only a
 * node holding an answer of its own, none under a collection path written with brackets.
 */
function rowFieldsOf(root: ComponentNode): Record<string, { collection: string; suffix: string }> {
  const fields = kernelRecord() as Record<string, { collection: string; suffix: string }>;
  const collections = buildRowCollections(root);
  const keys = buildRowKeys(root);
  const walk = (node: ComponentNode, bracketed: boolean): void => {
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        const collection = collections.get(child.id);
        const key = keys.get(child.id);
        const path = collectionPathOf(child);
        const under = bracketed || (path !== undefined && /[[\]]/.test(path));
        if (!under && collection !== undefined && key !== undefined && kernelFoldHoldsOwnAnswer(child)) {
          fields[child.id] = { collection, suffix: "." + key };
        }
        walk(child, under);
      }
    }
  };
  walk(root, false);
  return fields;
}

/**
 * Each component's requiredness, the per-entry states of every node the fold reads per entry, and
 * the per-entry requiredness of every field with a `requiredWhen` inside a section, over the
 * printed answers. `required` is there for every form; the per-entry maps only for a form with a
 * rule read per entry.
 */
export function computePdfRuleStates(input: PdfRuleStatesInput): PdfRuleStates {
  const { root, values, idValues, semantic } = input;
  const order: string[] = [];
  const nodeById = kernelRecord() as Record<string, ComponentNode>;
  const parentOf = kernelRecord() as Record<string, string>;
  const walk = (node: ComponentNode, parent: ComponentNode | undefined): void => {
    order.push(node.id);
    if (nodeById[node.id] === undefined) {
      nodeById[node.id] = node;
    }
    if (parent !== undefined && parentOf[node.id] === undefined) {
      parentOf[node.id] = parent.id;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, node);
      }
    }
  };
  walk(root, undefined);
  const ruleRequired = (node: ComponentNode, row?: KernelFoldRow): boolean => {
    const rule = kernelCompiledRule(node.rules?.requiredWhen);
    return rule !== undefined && evaluateExpression(rule, input.ruleContext(node, row)) === true;
  };
  // A field inside a section reads its rule here with no entry in scope, as the fold does: what an
  // entry with no answers reads; each entry holding answers is read below.
  const required = kernelFoldRequired(order, nodeById, parentOf, idValues, values, (node) => ruleRequired(node));
  const plan = kernelFoldRowPlan(order, nodeById, parentOf, buildCollectionOwners(root), rowFieldsOf(root));
  if (plan === undefined) {
    return { required };
  }
  const rows = kernelFoldRowStates(
    plan,
    values,
    values,
    idValues,
    semantic,
    nodeById,
    parentOf,
    (node, _idValues, _pathValues, row) => (row !== undefined ? input.resolve(node, row) : semantic[node.id]!),
    undefined
  );
  const rowRequired = kernelFoldRowRequired(plan, values, values, idValues, nodeById, (node, _ids, _paths, row) =>
    ruleRequired(node, row)
  );
  return {
    required,
    ...(Object.keys(rows).length > 0 ? { rows } : {}),
    ...(rowRequired !== undefined && Object.keys(rowRequired).length > 0 ? { rowRequired } : {})
  };
}

/** An own member of a record read from JSON, never one every object inherits. */
function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record !== undefined && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/**
 * The render model's inputs over {@link PdfRuleStates}: `requiredByComponent` from `required` (its
 * boolean entries), and the `rowStateOf` / `rowRequiredOf` hooks, a node's state (requiredness) in
 * an entry where the map lists it, else `undefined`, so its form-level reading stands. Nothing for
 * a map that is absent.
 */
export function pdfRuleStateInputs(
  states: PdfRuleStates
): Pick<RenderModelContext, "requiredByComponent" | "rowStateOf" | "rowRequiredOf"> {
  const { required, rows, rowRequired } = states;
  return {
    ...(required !== undefined
      ? {
          requiredByComponent: new Map(
            Object.keys(required)
              .filter((id) => typeof required[id] === "boolean")
              .map((id) => [id, required[id] === true] as const)
          )
        }
      : {}),
    ...(rows !== undefined
      ? { rowStateOf: (entry: string, componentId: string) => own(own(rows, entry), componentId) }
      : {}),
    ...(rowRequired !== undefined
      ? {
          rowRequiredOf: (entry: string, componentId: string) => {
            const required = own(own(rowRequired, entry), componentId);
            return typeof required === "boolean" ? required : undefined;
          }
        }
      : {})
  };
}
