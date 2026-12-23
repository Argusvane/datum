/**
 * Calculations and defaults that read a value no component of the form stores: the form is refused
 * when it is opened, and the server refuses it (`rule.readsUnownedKey`). Found through the runtime's
 * own check and worded once, for the Logic workspace's list and for the component's own notes. A read of
 * a field inside a data grid or a repeating section is worded apart: the field is there, but each
 * row has its own.
 */
import type { Expression } from "../../core/expressions/expression.js";
import { kernelComponentTreeFault } from "../../core/expressions/compile.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { buildRowKeys, collectionPathOf, holdsData } from "../../core/tree/data-scope.js";
import { kernelUnownedRuleReads } from "../../validation/wasm/kernel/rules.js";
import { feelName } from "../formula/feel-functions.js";
import { builderText, type BuilderTextKey, type BuilderTextOptions } from "./builder-texts.js";

/** A calculation (`value`) or a default (`defaultValue`) and the first path it reads that no component stores. */
export interface UnownedRead {
  componentId: string;
  key: string;
  path: string;
}

/**
 * Each calculation and default under `root` that reads a value no component stores, once per rule
 * in document order (`kernelUnownedRuleReads`), over the tree as the runtime reads it: a data grid
 * with no binding bound at its id. `treeOf` parses a stored rule. None for a tree no walk
 * survives, which is refused for that before this check.
 */
export function unownedReadsOf(
  root: ComponentNode,
  treeOf: (source: unknown) => Expression | undefined
): UnownedRead[] {
  return kernelComponentTreeFault(root) === undefined ? kernelUnownedRuleReads(normalizeDataGrids(root), treeOf) : [];
}

/** The component id a form-scoped path leads with: `rate`, of `rate` and of `rate.x`. */
export function leadingId(path: string): string {
  const end = path.search(/[.[]/);
  return end < 0 ? path : path.slice(0, end);
}

/** Where a field of a section's rows is: the section's id, and the field's key within a row. */
export interface RowField {
  section: string;
  key: string;
}

/** How a formula reads a field of a section's rows in all of them: its column, by its key (`key`, or a part under it). */
export function columnRead(field: RowField, key: string = field.key): string {
  return `pluck(${feelName(field.section)}, "${key}")`;
}

/** Each component under `root` that stores its answer in the rows of a data grid or a repeating section, by id. */
export function rowFieldsOf(root: ComponentNode): Map<string, RowField> {
  const keys = buildRowKeys(root);
  const fields = new Map<string, RowField>();
  const walk = (node: ComponentNode, section: string | undefined): void => {
    for (const child of Object.values(node.children ?? {}).flat()) {
      const key = keys.get(child.id);
      if (section !== undefined && key !== undefined && holdsData(child)) {
        fields.set(child.id, { section, key });
      }
      walk(child, collectionPathOf(child) === undefined ? section : child.id);
    }
  };
  walk(root, undefined);
  return fields;
}

/**
 * `read` in words, as the Logic list and the component's note say it: a field of the reader's own
 * row says how to read it there, a field of a section's rows how to read them all, and anything
 * else that no field stores it. `labelOf` names a component.
 */
export function unownedReadText(
  root: ComponentNode,
  read: UnownedRead,
  labelOf: (componentId: string) => string,
  text: BuilderTextOptions
): string {
  const target = labelOf(read.componentId);
  const rule = builderText(`logic.ruleName.${read.key}` as BuilderTextKey, undefined, text);
  const lead = leadingId(read.path);
  const fields = rowFieldsOf(root);
  const field = fields.get(lead);
  if (field === undefined) {
    return builderText("logic.diag.readsUnowned", { target, rule, path: read.path }, text);
  }
  const rest = read.path.slice(lead.length);
  const key = field.key + (rest.startsWith(".") ? rest : "");
  if (fields.get(read.componentId)?.section === field.section) {
    return builderText(
      "logic.diag.readsOwnRow",
      { target, rule, field: labelOf(lead), read: feelName(`row.${key}`) },
      text
    );
  }
  return builderText(
    "logic.diag.readsRows",
    {
      target,
      rule,
      field: labelOf(lead),
      section: labelOf(field.section),
      column: columnRead(field, key)
    },
    text
  );
}
