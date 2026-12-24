/**
 * How the rules and row fields of the form's components follow a rename, a move of row keys and
 * a copy. A component's rename reaches every rule that reads its id (`renameIdInRuleSource`: over
 * the parser's spans, a grid row's `row.<key>` reads left to the keys) and every repeating
 * section that lists it among its row fields; a move of row keys reaches the rules inside that
 * row (`row.<key>`) and, anywhere, a `pluck(<section>, "<key>")` or a `<section>.0.<key>` of the section; a copy's rules
 * and row fields read the copies. The rules and the row fields are the reference index's: each
 * component that has any, in tree order.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import {
  renameIdInRuleSource,
  renamePluckKeysInRuleSource,
  renameRowKeysInRuleSource,
  repointLeadingIds,
  unparsedFormulaNaming,
  type PluckKeyMove
} from "../formula/rename.js";
import { collectFormReferences, formNodeAt } from "./collect-form.js";

/** Every component under `root` whose rules the index finds, in tree order, with its rules. */
export function ruleHolders(root: ComponentNode): Array<{ node: ComponentNode; rules: ComponentRules }> {
  const out: Array<{ node: ComponentNode; rules: ComponentRules }> = [];
  let last: ComponentNode | undefined;
  for (const reference of collectFormReferences(root)) {
    if (reference.kind !== "rule") {
      continue;
    }
    const node = formNodeAt(root, reference.site.path);
    if (node !== last) {
      out.push({ node, rules: node.rules as ComponentRules });
      last = node;
    }
  }
  return out;
}

/**
 * `rules` with every rule that reads `from` rewritten to read `to` (`renameIdInRuleSource`: a
 * formula string over the parser's spans, the object form through its formula), the same object
 * when none does; and, per rule, a formula that spells `from` but does
 * not parse, left as written. Every key of the object is a rule, so every key is read. A read of
 * a row's key (`row.sku`) is not the id's: it follows the keys the rename moved instead.
 */
export function renameRules(
  rules: ComponentRules,
  from: string,
  to: string
): { rules: ComponentRules; unparsed: Array<{ rule: string; formula: string }> } {
  const unparsed: Array<{ rule: string; formula: string }> = [];
  let next: Record<string, unknown> | undefined;
  for (const [key, rule] of Object.entries(rules)) {
    const formula = unparsedFormulaNaming(rule, from);
    if (formula !== undefined) {
      unparsed.push({ rule: key, formula });
    }
    const renamed = renameIdInRuleSource(rule, from, to);
    if (renamed !== rule) {
      next ??= { ...rules };
      next[key] = renamed;
    }
  }
  return { rules: next === undefined ? rules : (next as ComponentRules), unparsed };
}

/**
 * `rules` with each rule's reads of its row's keys following `keys` (the keys that moved in the
 * row the rules sit in, none when they sit in no such row) and each read of a section's column
 * following `plucked`: a copy of every entry, each the same rule when nothing in it moved.
 */
export function moveRowKeysInRules(
  rules: ComponentRules,
  keys: ReadonlyArray<{ from: string; to: string }> | undefined,
  plucked: readonly PluckKeyMove[]
): ComponentRules {
  return Object.fromEntries(
    Object.entries(rules).map(([key, rule]) => [
      key,
      renamePluckKeysInRuleSource(keys ? renameRowKeysInRuleSource(rule, keys) : rule, plucked)
    ])
  ) as ComponentRules;
}

/** The repeating sections under `root` that list `id` among their row fields, each once, in tree order. */
export function rowFieldHolders(root: ComponentNode, id: string): ComponentNode[] {
  const out: ComponentNode[] = [];
  for (const reference of collectFormReferences(root)) {
    if (reference.kind === "row-field" && reference.target.type === "component" && reference.target.id === id) {
      const holder = formNodeAt(root, reference.site.path);
      if (out[out.length - 1] !== holder) {
        out.push(holder);
      }
    }
  }
  return out;
}

/** `rules` with each rule's reads of a renamed node led by its new id (`renames`, old id → new id; {@link repointLeadingIds}): a copy of every entry. */
export function repointRules(rules: ComponentRules, renames: ReadonlyMap<string, string>): ComponentRules {
  return Object.fromEntries(
    Object.entries(rules).map(([key, rule]) => [key, repointLeadingIds(rule, renames)])
  ) as ComponentRules;
}

/**
 * A copy's references re-pointed at the copies (`renames`, each copied id → its copy's), in
 * place, the copy being the caller's own: every component's rules under `root` read a copied
 * node by its new id ({@link repointRules}), and a repeating section's row fields list the copies.
 */
export function repointCopiedReferences(root: ComponentNode, renames: ReadonlyMap<string, string>): void {
  let last: ComponentNode | undefined;
  for (const reference of collectFormReferences(root)) {
    const node = formNodeAt(root, reference.site.path);
    if (reference.kind === "row-field" && reference.target.type === "component") {
      node.collection!.itemFields![reference.site.path[reference.site.path.length - 1] as number] =
        renames.get(reference.target.id) ?? reference.target.id;
    } else if (reference.kind === "rule" && node !== last) {
      node.rules = repointRules(node.rules as ComponentRules, renames);
      last = node;
    }
  }
}

/**
 * The repeating sections under `root` outside `ids` that list one of `ids` among their row fields,
 * each once, in tree order, with the list they keep once those are taken out: what a removal of
 * `ids` leaves them. A section inside the removal goes with it.
 */
export function rowFieldsWithout(
  root: ComponentNode,
  ids: ReadonlySet<string>
): Array<{ holder: ComponentNode; kept: string[] }> {
  const out: Array<{ holder: ComponentNode; kept: string[] }> = [];
  for (const reference of collectFormReferences(root)) {
    if (reference.kind !== "row-field" || reference.target.type !== "component" || !ids.has(reference.target.id)) {
      continue;
    }
    const holder = formNodeAt(root, reference.site.path);
    if (!ids.has(holder.id) && out[out.length - 1]?.holder !== holder) {
      out.push({ holder, kept: holder.collection!.itemFields!.filter((id) => !ids.has(id)) });
    }
  }
  return out;
}
