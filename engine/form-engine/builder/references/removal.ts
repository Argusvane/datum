/**
 * Whether a reference reads what a removal takes: a component and everything inside it, the data
 * paths they sit at, the keys the fields have in their rows and the keys a `pluck` names them by.
 * How each kind is read is its registry entry's `reads`; this module says what that means for a
 * removal, and what a template text keeps once the placeholders that read it are taken out.
 *
 * What counts as a read is what a rename follows (`renameIdInRuleSource`,
 * `renameRowKeysInRuleSource`, `renamePluckKeysInRuleSource`, `renameFormulaPath`), probed with a
 * rename to a name no one can have, so the two agree on what "names a component" means.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import { rewritePlaceholders, scanPlaceholders } from "../../core/text/placeholders.js";
import { buildDataPaths, buildRowCollections, buildRowKeys, collectionPathOf } from "../../core/tree/data-scope.js";
import { isRecord } from "../../core/util/values.js";
import { printSlotReadsAnswer } from "../../render/print/slot-text.js";
import {
  formulaMentionsField,
  placeholderFieldPath,
  placeholderPathNamesField,
  renameFormulaPath,
  renameIdInRuleSource,
  renamePluckKeysInRuleSource,
  renameRowKeysInRuleSource,
  renameValuePathByMove,
  unparsedFormulaNaming,
  type PluckKeyMove
} from "../formula/rename.js";
import { referenceKind } from "./registry.js";
import { renameConditionPaths } from "./rewrite-journeys.js";
import type { Reference } from "./reference-types.js";
import { walkNodes } from "../../core/tree/walk.js";

/** A hand-built stand-in for an id no one can have: renaming to it shows whether a source reads the id. */
const PROBE = "\u0001gone";

/**
 * The data paths of a subtree's ids, by the id set {@link removalOf} made. A PDF repeat or table
 * binds by data path (`collectionPath`), and a component in a scoping container, with a data key,
 * or with its own collection path sits at a path other than its id (`grp.items` for the id
 * `items`), so the path readers match these as well as the ids.
 */
const DATA_PATHS = new WeakMap<ReadonlySet<string>, ReadonlySet<string>>();

/**
 * The row keys of a subtree's fields, by the id set {@link removalOf} made, each with the sections
 * whose entries hold it: a rule anywhere reads a column of a section by key
 * (`pluck(items, "<key>")`), never by id. Read as moves to a key no one has, as the probe reads.
 */
const PLUCK_KEYS = new WeakMap<ReadonlySet<string>, readonly PluckKeyMove[]>();

/**
 * What a removal takes with the component: the ids of the subtree, the row each component sits
 * in, and the keys the subtree's fields have in each row. A rule inside a grid row reads the
 * fields of its row by key (`row.sku`), which is not their id when the field has a data key.
 */
export interface Removal {
  readonly ids: ReadonlySet<string>;
  readonly rows: ReadonlyMap<string, string>;
  readonly rowKeys: ReadonlyMap<string, readonly string[]>;
  /** Where the subtree's data sits, as `buildDataPaths` has it (`items[].sku`): what reads an answer by value path alone reads. */
  readonly paths: readonly string[];
  /** Every id of the form, so a PDF field's binding by another component's id is told from one by a value path ({@link componentIdReads}). */
  readonly formIds?: ReadonlySet<string>;
}

/** `id` and every id inside it, with their data paths and pluck keys remembered for the readers. */
function subtreeIds(root: ComponentNode, id: string): Set<string> {
  const result = subtreeIdsOnly(root, id);
  const paths = buildDataPaths(root);
  const pathSet = new Set<string>();
  for (const member of result) {
    const path = paths.get(member);
    if (path !== undefined && path !== member) {
      pathSet.add(path.replace(/\[\]/g, ""));
    }
  }
  DATA_PATHS.set(result, pathSet);
  const keyOf = buildRowKeys(root);
  const rows = buildRowCollections(root);
  const sections = new Map<string, string[]>();
  walkNodes(root, (node) => {
    const collection = node === root ? undefined : collectionPathOf(node);
    if (collection !== undefined) {
      sections.set(collection, [...(sections.get(collection) ?? []), node.id]);
    }
  });
  const plucked: PluckKeyMove[] = [];
  for (const member of result) {
    const key = keyOf.get(member);
    const row = rows.get(member);
    const holders = row === undefined ? undefined : sections.get(row);
    if (key !== undefined && holders !== undefined) {
      plucked.push({ sections: holders, from: key, to: key + PROBE });
    }
  }
  PLUCK_KEYS.set(result, plucked);
  return result;
}

function subtreeIdsOnly(root: ComponentNode, id: string): Set<string> {
  const found = new Set<string>([id]);
  const visit = (node: ComponentNode, inside: boolean): void => {
    const within = inside || node.id === id;
    if (within) {
      found.add(node.id);
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child, within);
      }
    }
  };
  visit(root, false);
  return found;
}

/** What removing `componentId` from the form under `root` takes ({@link Removal}). */
export function removalOf(root: ComponentNode, componentId: string): Removal {
  const ids = subtreeIds(root, componentId);
  const rows = buildRowCollections(root);
  const keyOf = buildRowKeys(root);
  const rowKeys = new Map<string, string[]>();
  const dataPaths = buildDataPaths(root);
  const paths: string[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    const key = keyOf.get(id);
    if (row !== undefined && key !== undefined) {
      rowKeys.set(row, [...(rowKeys.get(row) ?? []), key]);
    }
    const path = id === root.id ? undefined : dataPaths.get(id);
    if (path !== undefined && path !== "") {
      paths.push(path);
    }
  }
  return { ids, rows, rowKeys, paths, formIds: subtreeIdsOnly(root, root.id) };
}

/**
 * Whether a generated layout's field binding (`componentId`) names a component the removal takes,
 * as the renderer resolves it (`PdfModelIndex.named`): its id exactly, or its value path outside
 * any collection, exactly, unless that is the id of a component the removal leaves, which the
 * renderer finds first.
 */
export function componentIdReads(value: string, removal: Removal): boolean {
  if (removal.ids.has(value)) {
    return true;
  }
  return removal.formIds?.has(value) !== true && removal.paths.some((path) => path === value && !path.includes("[]"));
}

/**
 * Whether a placeholder of the printed form's header or footer reads an answer the removal takes:
 * one that reads an answer at all (`printSlotReadsAnswer`), at a value path that is, or lies
 * under, one of the subtree's (an entry's index read as `[]`), as its follow-up moves it
 * (`moveValuePath`).
 */
export function answerPathReads(path: string, removal: Removal): boolean {
  return (
    printSlotReadsAnswer(path) &&
    removal.paths.some((at) => renameValuePathByMove(path, { from: at, to: at + PROBE }) !== path)
  );
}

/** Whether a header or footer text has a placeholder that reads an answer the removal takes ({@link answerPathReads}). */
export function answerTextReads(value: unknown, removal: Removal): boolean {
  return (
    typeof value === "string" &&
    scanPlaceholders(value).some((piece) => "path" in piece && answerPathReads(piece.path, removal))
  );
}

/** The keys, in the row the component `nodeId` sits in, of the fields a removal takes. */
export function rowKeysOf(removal: Removal, nodeId: string): readonly string[] {
  const row = removal.rows.get(nodeId);
  return row === undefined ? [] : (removal.rowKeys.get(row) ?? []);
}

/** The formula texts a stored rule holds: the string itself, or the object form's `formula`. */
function formulaTexts(rule: unknown): string[] {
  if (typeof rule === "string") {
    return [rule];
  }
  return isRecord(rule) && typeof rule.formula === "string" ? [rule.formula] : [];
}

/**
 * Whether a stored rule (formula or object form) reads any of `ids`, or spells one in a
 * formula that does not parse. `rowKeys` are the keys, in the row the rule sits in, of the
 * fields among `ids`: a rule reads a field of its row as `row.<key>`, never as `row.<id>`. A
 * rule anywhere reads one as a column of its section, `pluck(items, "<key>")`. A
 * formula is looked at lexically first, once per id and without parsing, and only the ids it
 * spells are probed with a rename (a parse each), so a rule is not parsed once per id of a
 * large subtree.
 */
export function ruleReads(rule: unknown, ids: ReadonlySet<string>, rowKeys: readonly string[] = []): boolean {
  if (rule === undefined || rule === null) {
    return false;
  }
  for (const text of formulaTexts(rule)) {
    if (plucksRemoval(text, ids)) {
      return true;
    }
    for (const id of ids) {
      if (
        formulaMentionsField(text, id) &&
        (renameIdInRuleSource(text, id, id + PROBE) !== text || unparsedFormulaNaming(text, id) !== undefined)
      ) {
        return true;
      }
    }
    for (const key of rowKeys) {
      if (
        formulaMentionsField(text, key) &&
        renameRowKeysInRuleSource(text, [{ from: key, to: key + PROBE }]) !== text
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Whether the formula `text` reads a column of a section the removal takes a field of (`pluck(items, "<key>")`, `items.0.<key>`). */
function plucksRemoval(text: string, ids: ReadonlySet<string>): boolean {
  const plucked = PLUCK_KEYS.get(ids) ?? [];
  const spelt = plucked.filter(
    (key) => text.includes(key.from) && key.sections.some((section) => formulaMentionsField(text, section))
  );
  return spelt.length > 0 && renamePluckKeysInRuleSource(text, spelt) !== text;
}

/**
 * Whether a journey condition (a formula, its object form, or an expression tree) reads any of
 * `ids`, or spells one in a formula that does not parse: by its form-scoped paths, as its rename
 * follows them ({@link renameConditionPaths}, probed), and by a formula's `pluck` of a column the
 * removal takes. A condition's text is looked at lexically
 * first, once per id, so only the ids it spells are probed.
 */
export function conditionReads(condition: unknown, ids: ReadonlySet<string>): boolean {
  if (condition === undefined || condition === null) {
    return false;
  }
  const text = typeof condition === "string" ? condition : JSON.stringify(condition);
  let formula: string | undefined;
  if (typeof condition === "string") {
    formula = condition;
  } else if (isRecord(condition) && condition.kind === undefined && typeof condition.formula === "string") {
    formula = condition.formula;
  }
  if (formula !== undefined && plucksRemoval(formula, ids)) {
    return true;
  }
  for (const id of ids) {
    if (
      formulaMentionsField(text, id) &&
      (renameConditionPaths(condition, id, id + PROBE) !== condition ||
        (formula !== undefined && unparsedFormulaNaming(formula, id) !== undefined))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a form path (`address.city`, `row.amount`, `items[0].sku`) leads with one of `ids` or
 * their data paths. The data paths are held without entry marks, so an entry index in the path
 * (`[0]`, `[]`) is read past.
 */
export function pathReads(path: unknown, ids: ReadonlySet<string>): boolean {
  if (typeof path !== "string") {
    return false;
  }
  const bare = path.replace(/\[\d*\]/g, "");
  for (const id of [...ids, ...(DATA_PATHS.get(ids) ?? [])]) {
    if (renameFormulaPath(path, id, id + PROBE) !== path || renameFormulaPath(bare, id, id + PROBE) !== bare) {
      return true;
    }
  }
  return false;
}

/**
 * Whether an expression tree (a text block's computed words) reads the subtree: a `path` node
 * anywhere in it whose path names one of `ids` or their data paths ({@link pathReads}), as its
 * rename follows the paths (`renameInExpressionTree`). Strings inside a tree are literals,
 * operators and function names, never paths.
 */
export function expressionReads(tree: unknown, ids: ReadonlySet<string>): boolean {
  if (Array.isArray(tree)) {
    return tree.some((item) => expressionReads(item, ids));
  }
  if (!isRecord(tree)) {
    return false;
  }
  if (tree.kind === "path" && typeof tree.path === "string") {
    return pathReads(tree.path, ids);
  }
  return Object.values(tree).some((item) => expressionReads(item, ids));
}

/** Every text of a plain or localized value (the default and each translation). */
export function textsOf(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return isRecord(value) ? Object.values(value).filter((entry): entry is string => typeof entry === "string") : [];
}

/**
 * Whether a placeholder's path (`id`, `id.sub`, a data path, an entry's `items[0].sku`, an
 * enclosing entry's `$ancestor.items.sku`) reads the subtree. A bare path is always a field's;
 * `{{$row.key}}` names a field of the repeat's entry by its key, and any other `$` name is the
 * renderer's, so neither reads the form.
 */
function placeholderReads(path: string, ids: ReadonlySet<string>): boolean {
  const field = placeholderFieldPath(path);
  if (field === undefined) {
    return false;
  }
  const bare = field.replace(/\[\d*\]/g, "");
  for (const id of [...ids, ...(DATA_PATHS.get(ids) ?? [])]) {
    if (placeholderPathNamesField(field, id) || placeholderPathNamesField(bare, id)) {
      return true;
    }
  }
  return false;
}

/** Whether a template text (plain or localized) has a placeholder that reads the subtree. */
export function textReads(value: unknown, ids: ReadonlySet<string>): boolean {
  return textsOf(value).some((text) =>
    scanPlaceholders(text).some((piece) => "path" in piece && placeholderReads(piece.path, ids))
  );
}

/** A template text (plain or localized) with the placeholders that read the subtree taken out; the value itself when none does. */
export function textWithout(value: unknown, ids: ReadonlySet<string>): unknown {
  const strip = (text: string): string =>
    rewritePlaceholders(text, (path) => (placeholderReads(path, ids) ? null : path));
  if (typeof value === "string") {
    return strip(value);
  }
  if (!isRecord(value)) {
    return value;
  }
  // Set inside the callback below, which the narrowing from this assignment cannot see.
  let changed = false as boolean;
  const next = Object.fromEntries(
    Object.entries(value).map(([locale, text]) => {
      const kept = typeof text === "string" ? strip(text) : text;
      changed ||= kept !== text;
      return [locale, kept];
    })
  );
  return changed ? next : value;
}

/**
 * Whether `reference` reads what `removal` takes, as its kind reads ({@link referenceKind}): an
 * id by the subtree's ids, a binding or a path by their ids and data paths, a formula by its
 * paths (a rule of the form also by the keys of its row), a journey condition by its form-scoped
 * paths, a template text by its placeholders, an expression tree by its `path` nodes, a key of a
 * map by the subtree's ids, a row key by the keys the removed fields have in the row it names. A kind read in none of these ways (a worked-out value's formula over
 * the page's own fields, a page, a language) reads nothing a removal takes.
 */
export function referenceReadsRemoval(reference: Reference, removal: Removal): boolean {
  const { target } = reference;
  switch (referenceKind(reference.kind).reads) {
    case "id":
      return target.type === "component" && removal.ids.has(target.id);
    case "bound-id":
      // A field's component id names a component by its id or its value path outside any
      // collection, exactly, as the renderer resolves it; a repeat's collection path is a path.
      return target.type === "component"
        ? componentIdReads(target.id, removal)
        : pathReads(target.type === "value-path" ? target.path : undefined, removal.ids);
    case "path":
      return pathReads(target.type === "value-path" ? target.path : undefined, removal.ids);
    case "formula": {
      const source = target.type === "formula" ? target.source : undefined;
      const rowKeys =
        reference.site.document === "form" && reference.site.nodeId !== undefined
          ? rowKeysOf(removal, reference.site.nodeId)
          : [];
      return ruleReads(source, removal.ids, rowKeys);
    }
    case "condition":
      return target.type === "condition" && conditionReads(target.source, removal.ids);
    case "template":
      return target.type === "template" && textReads(target.text, removal.ids);
    case "answer-template":
      return target.type === "template" && answerTextReads(target.text, removal);
    case "expression":
      return target.type === "expression" && expressionReads(target.tree, removal.ids);
    case "row-key":
      // A key in the row of a collection, as written (`add row to items with sku = 1`): one of the removed fields' keys in that row.
      return (
        target.type === "row-key" &&
        target.collection !== undefined &&
        (removal.rowKeys.get(target.collection) ?? []).includes(target.key)
      );
    case "key":
      // A map keyed by a component's id (a Check answers row's wording): the id itself.
      return target.type === "component" && removal.ids.has(target.id);
    default:
      return false;
  }
}

/**
 * `rules` without the ones that read any of `ids`: the same object when none does, `undefined`
 * when none is left. The controller applies it to the open drafts too, so a Save cannot write
 * a removed component's reference back.
 */
export function rulesWithout(
  rules: ComponentRules,
  ids: ReadonlySet<string>,
  rowKeys: readonly string[] = []
): ComponentRules | undefined {
  const entries = Object.entries(rules);
  const kept = entries.filter(([, value]) => !ruleReads(value, ids, rowKeys));
  if (kept.length === entries.length) {
    return rules;
  }
  return kept.length === 0 ? undefined : (Object.fromEntries(kept) as ComponentRules);
}
