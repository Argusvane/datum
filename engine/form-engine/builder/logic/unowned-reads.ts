/**
 * Rules that read a value no component of the form stores, worded once for the Logic workspace's
 * list, the component's own notes and the canvas after a move. With a calculation or a default that
 * reads one the form is refused when it is opened, and the server refuses it
 * (`rule.readsUnownedKey`): found through the runtime's own check. With any other rule the form
 * opens, but the read never has an answer: named here where the rule reads, by its id, a field
 * inside a data grid or a repeating section, which is there, but each row has its own. (One that
 * reads what is no field at all is the Logic list's `reads-missing-field`.)
 */
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import type { Expression } from "../../core/expressions/expression.js";
import { extractDependencies } from "../../core/rules/dependencies/dependency-extractor.js";
import { kernelComponentTreeFault } from "../../core/expressions/compile.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { buildRowKeys, buildValuePaths, collectionPathOf, holdsData } from "../../core/tree/data-scope.js";
import { asRecord } from "../../core/util/values.js";
import { kernelUnownedRuleReads } from "../../validation/wasm/kernel/rules.js";
import { feelName } from "../formula/feel-functions.js";
import { ruleText } from "../property-editor/rule-source.js";
import { walkNodes } from "../../core/tree/walk.js";
import { builderText, type BuilderTextKey, type BuilderTextOptions } from "./builder-texts.js";

/** A rule, by its component and key, and the first path it reads that no component stores. */
export interface UnownedRead {
  componentId: string;
  key: string;
  path: string;
}

/** Whether the form is refused for `read` when it is opened: a calculation's or a default's. */
export function refusesForm(read: UnownedRead): boolean {
  return read.key === "value" || read.key === "defaultValue";
}

/**
 * Each rule under `root` that reads a value no component stores, once per rule: the calculations
 * and defaults the form is refused for (`kernelUnownedRuleReads`), then the other rules that read a
 * field of a section's rows by its id, both in document order, over the tree as the runtime reads
 * it: a data grid with no binding bound at its id. `treeOf` parses a stored rule. None for a tree
 * no walk survives, which is refused for that before this check.
 */
export function unownedReadsOf(
  root: ComponentNode,
  treeOf: (source: unknown) => Expression | undefined
): UnownedRead[] {
  if (kernelComponentTreeFault(root) !== undefined) {
    return [];
  }
  const bound = normalizeDataGrids(root);
  return [...kernelUnownedRuleReads(bound, treeOf), ...unansweredReadsOf(bound, treeOf)];
}

/** Every key a component's `rules` may hold a rule under that is no calculation, which the form opens with whatever it reads. */
const CONDITION_KEYS: ReadonlySet<string> = new Set([
  "visibleWhen",
  "enabledWhen",
  "readonlyWhen",
  "requiredWhen",
  "validWhen",
  "filter",
  "navigationGating",
  "minRows",
  "maxRows"
]);

/** The conditions and row bounds under `root` that read a field of a section's rows by its id, each with the first such read. */
function unansweredReadsOf(root: ComponentNode, treeOf: (source: unknown) => Expression | undefined): UnownedRead[] {
  const fields = rowFieldsOf(root);
  if (fields.size === 0) {
    return [];
  }
  // A field outside every row that stores where a row's field would on its own answers for that id too.
  const paths = buildValuePaths(root);
  const sections = rowSectionsOf(root);
  const answered = new Set<string>();
  walkNodes(root, (node) => {
    if (node !== root && !sections.has(node.id) && holdsData(node)) {
      answered.add(paths.get(node.id) ?? node.id);
    }
  });
  const unanswered = [...fields.keys()].filter((id) => !answered.has(paths.get(id) ?? id));
  const ids = new Set(unanswered);
  const found: UnownedRead[] = [];
  walkNodes(root, (node) => {
    for (const [key, source] of Object.entries(asRecord(node.rules))) {
      const text = ruleText(source);
      // Looked at lexically first: a rule that spells none of the fields is not parsed.
      if (!CONDITION_KEYS.has(key) || (text !== undefined && !unanswered.some((id) => text.includes(id)))) {
        continue;
      }
      const tree = source ? treeOf(source) : undefined;
      const path =
        tree &&
        [...extractDependencies(tree)].find((read) => !isScopedExpressionPath(read) && ids.has(leadingId(read)));
      if (path !== undefined) {
        found.push({ componentId: node.id, key, path });
      }
    }
  });
  return found;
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

/** The id of the section in whose row each component under `root` sits, for every component in a row; a section in another's row is in that row. */
function rowSectionsOf(root: ComponentNode): Map<string, string> {
  const sections = new Map<string, string>();
  const walk = (node: ComponentNode, section: string | undefined): void => {
    for (const child of Object.values(node.children ?? {}).flat()) {
      if (section !== undefined) {
        sections.set(child.id, section);
      }
      walk(child, collectionPathOf(child) === undefined ? section : child.id);
    }
  };
  walk(root, undefined);
  return sections;
}

/**
 * The id of the section whose row the rules of `componentId` read as `row.`: none outside every
 * row, and none for a section, whose own rules (its row bounds too) are the whole section's and
 * read no row it sits in.
 */
export function rowReadBy(root: ComponentNode, componentId: string): string | undefined {
  let section: string | undefined;
  walkNodes(root, (node) => {
    if (node.id === componentId && collectionPathOf(node) === undefined) {
      section = rowSectionsOf(root).get(componentId);
    }
  });
  return section;
}

/** Each component under `root` that stores its answer in the rows of a data grid or a repeating section, by id. */
export function rowFieldsOf(root: ComponentNode): Map<string, RowField> {
  const keys = buildRowKeys(root);
  const sections = rowSectionsOf(root);
  const fields = new Map<string, RowField>();
  walkNodes(root, (node) => {
    const key = keys.get(node.id);
    const section = sections.get(node.id);
    if (section !== undefined && key !== undefined && holdsData(node)) {
      fields.set(node.id, { section, key });
    }
  });
  return fields;
}

/** What to write in place of a read that never has an answer: the read itself, or the column of a field in other rows. */
export type InsteadOfRead = { read: string } | { field: string; section: string; column: string };

/** A read that never has an answer (`path`, in the rule `rule` of `target`) in words, with what to write instead. */
export function unansweredReadText(
  params: { target: string; rule: string; path: string },
  instead: InsteadOfRead,
  text: BuilderTextOptions
): string {
  return "read" in instead
    ? builderText("logic.diag.readsUnanswered", { ...params, ...instead }, text)
    : builderText("logic.diag.readsUnansweredRows", { ...params, ...instead }, text);
}

/**
 * `read` in words, as the Logic list and the component's note say it: a field of the reader's own
 * row says how to read it there, a field of a section's rows how to read them all, and anything
 * else that no field stores it. A calculation or a default says that the form cannot open, any
 * other rule that the read never has an answer. `labelOf` names a component.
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
  const ownRow = rowReadBy(root, read.componentId) === field.section;
  if (!refusesForm(read)) {
    // The field has an answer in its own row, only not by its id, so there the id is what is named.
    return ownRow
      ? unansweredReadText({ target, rule, path: read.path }, { read: feelName(`row.${key}`) }, text)
      : unansweredReadText(
          { target, rule, path: labelOf(lead) },
          { field: labelOf(lead), section: labelOf(field.section), column: columnRead(field, key) },
          text
        );
  }
  if (ownRow) {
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
